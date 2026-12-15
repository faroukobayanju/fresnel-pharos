import { decodeAbiParameters, getAddress } from 'viem';
import {
  decodeChallengeDecision,
  encodeCheckPaymentCall,
  encodeWillPayCall,
  type DecodedChallengeDecision,
} from './abi.js';
import { PHAROS_ATLANTIC } from './constants.js';
import type { FlightCheckRpcClient } from './rpc.js';
import type {
  Address,
  GuardPolicy,
  GuardVerdict,
  Hex,
  PaymentContext,
  PreflightCheck,
  QuotaRisk,
} from './types.js';

const DEFAULT_MAX_GAS_LIMIT = 500_000n;
const DEFAULT_MAX_GAS_INFLATION_RATIO = 3;
// Ignore small integers, offsets, timestamps, and gwei values inside 32-byte ABI words.
const MIN_ABI_WORD_ADDRESS_VALUE = 0xffffffffffffn;

function isChallengeSponsorAddress(sponsor: Address): boolean {
  return (
    sponsor.toLowerCase() ===
    PHAROS_ATLANTIC.contracts.challengeSponsor.toLowerCase()
  );
}

function isLegacyKnownSponsor(sponsor: Address): boolean {
  const lower = sponsor.toLowerCase();
  return (
    lower === PHAROS_ATLANTIC.contracts.targetedSponsor.toLowerCase() ||
    lower === PHAROS_ATLANTIC.contracts.faucetSponsor.toLowerCase()
  );
}

function checkChainId(ctx: PaymentContext): PreflightCheck {
  const expectedChainId = BigInt(PHAROS_ATLANTIC.chainId);
  const passed = ctx.chainId === expectedChainId;
  return {
    id: 'chain-id',
    name: 'Chain ID Verification',
    severity: passed ? 'PASS' : 'BLOCK',
    passed,
    message: passed
      ? `Chain ID matches Pharos Atlantic Testnet (${PHAROS_ATLANTIC.chainId}).`
      : `Unexpected chainId ${ctx.chainId}; expected ${PHAROS_ATLANTIC.chainId} (Pharos Atlantic Testnet).`,
    remediation: passed
      ? undefined
      : `Set PaymentContext.chainId to ${PHAROS_ATLANTIC.chainId}n before signing or broadcasting a Type 0x53 transaction.`,
    details: {
      expectedChainId: PHAROS_ATLANTIC.chainId,
      actualChainId: ctx.chainId.toString(),
    },
  };
}

async function checkSenderActivation(
  rpc: FlightCheckRpcClient,
  sender: Address,
  policy?: GuardPolicy,
): Promise<PreflightCheck> {
  const activation = await rpc.checkActivation(sender);
  const requireActivated = policy?.requireActivatedSender !== false;

  if (activation.isActivated) {
    return {
      id: 'sender-activation',
      name: 'Sender Activation',
      severity: 'PASS',
      passed: true,
      message: activation.reason,
      details: {
        sender,
        isActivated: true,
        nonce: activation.nonce.toString(),
        balanceWei: activation.balanceWei.toString(),
      },
    };
  }

  if (!requireActivated) {
    return {
      id: 'sender-activation',
      name: 'Sender Activation',
      severity: 'WARN',
      passed: true,
      message: `Sender ${sender} is unactivated (nonce=0, balanceWei=0), permitted by policy.requireActivatedSender=false.`,
      remediation:
        'Activate the sender once with a small PROS transfer or transaction before production sponsorship.',
      details: {
        sender,
        isActivated: false,
        nonce: activation.nonce.toString(),
        balanceWei: activation.balanceWei.toString(),
      },
    };
  }

  return {
    id: 'sender-activation',
    name: 'Sender Activation',
    severity: 'BLOCK',
    passed: false,
    message: activation.reason,
    remediation: `Fund ${sender} with a small initial PROS deposit or send one regular transaction so nonce > 0 or balance > 0 before sending Type 0x53 transactions.`,
    details: {
      sender,
      isActivated: false,
      nonce: activation.nonce.toString(),
      balanceWei: activation.balanceWei.toString(),
    },
  };
}

function checkValueIsolation(
  ctx: PaymentContext,
  policy?: GuardPolicy,
): PreflightCheck {
  const nonZeroCalls = ctx.calls
    .map((call, index) => ({ index, to: call.to, value: call.value }))
    .filter((entry) => entry.value !== 0n);

  if (nonZeroCalls.length === 0) {
    return {
      id: 'value-isolation',
      name: 'Value Isolation',
      severity: 'PASS',
      passed: true,
      message: `All ${ctx.calls.length} call(s) carry value = 0 wei (sponsor-safe value isolation).`,
      details: { callCount: ctx.calls.length, nonZeroCallIndices: [] },
    };
  }

  const totalValueWei = nonZeroCalls.reduce((sum, entry) => sum + entry.value, 0n);
  if (policy?.allowNonZeroValue === true) {
    return {
      id: 'value-isolation',
      name: 'Value Isolation',
      severity: 'PASS',
      passed: true,
      message: `Non-zero call.value (${totalValueWei} wei across ${nonZeroCalls.length} call(s)) allowed by policy.allowNonZeroValue.`,
      details: {
        callCount: ctx.calls.length,
        nonZeroCallIndices: nonZeroCalls.map((entry) => entry.index),
        totalValueWei: totalValueWei.toString(),
      },
    };
  }

  const summaryList = nonZeroCalls
    .map((entry) => `#${entry.index} -> ${entry.to} (${entry.value} wei)`)
    .join(', ');

  return {
    id: 'value-isolation',
    name: 'Value Isolation',
    severity: 'BLOCK',
    passed: false,
    message: `Unauthorized non-zero call.value detected on call(s): ${summaryList}.`,
    remediation:
      'Set call.value to 0n on sponsored calls, or set policy.allowNonZeroValue = true if a native PROS transfer is explicitly intended.',
    details: {
      callCount: ctx.calls.length,
      nonZeroCallIndices: nonZeroCalls.map((entry) => entry.index),
      totalValueWei: totalValueWei.toString(),
    },
  };
}

function checkTargetSelectorAllowlist(
  ctx: PaymentContext,
  policy?: GuardPolicy,
): PreflightCheck {
  const allowedTargets = policy?.allowedTargets?.map((t) => t.toLowerCase());
  const allowedSelectors = policy?.allowedSelectors?.map((s) => s.toLowerCase());

  if (allowedTargets === undefined && allowedSelectors === undefined) {
    return {
      id: 'target-selector-allowlist',
      name: 'Target & Selector Allowlist',
      severity: 'PASS',
      passed: true,
      message: `No target or selector allowlist configured; ${ctx.calls.length} call(s) permitted.`,
      details: { callCount: ctx.calls.length },
    };
  }

  const violations: Array<{
    index: number;
    to: Address;
    selector: string | null;
    reason: string;
  }> = [];

  ctx.calls.forEach((call, index) => {
    const selector =
      call.data.length >= 10 ? call.data.slice(0, 10).toLowerCase() : null;

    if (allowedTargets !== undefined && !allowedTargets.includes(call.to.toLowerCase())) {
      violations.push({
        index,
        to: call.to,
        selector,
        reason: `target ${call.to} is not in policy.allowedTargets`,
      });
    }

    if (
      allowedSelectors !== undefined &&
      (!selector || !allowedSelectors.includes(selector))
    ) {
      violations.push({
        index,
        to: call.to,
        selector,
        reason: `selector ${selector ?? '<missing>'} is not in policy.allowedSelectors`,
      });
    }
  });

  if (violations.length === 0) {
    return {
      id: 'target-selector-allowlist',
      name: 'Target & Selector Allowlist',
      severity: 'PASS',
      passed: true,
      message: `All ${ctx.calls.length} call(s) match policy.allowedTargets / policy.allowedSelectors.`,
      details: { callCount: ctx.calls.length },
    };
  }

  return {
    id: 'target-selector-allowlist',
    name: 'Target & Selector Allowlist',
    severity: 'BLOCK',
    passed: false,
    message: violations.map((v) => `Call #${v.index}: ${v.reason}`).join('; '),
    remediation:
      'Restrict calls to approved contract addresses and 4-byte function selectors, or update guard policy allowlists.',
    details: { violations },
  };
}

function extractEmbeddedAddresses(payerData: Hex): Address[] {
  const hexBody = payerData.startsWith('0x')
    ? payerData.slice(2).toLowerCase()
    : payerData.toLowerCase();

  if (hexBody.length === 0 || !/^[0-9a-f]+$/.test(hexBody)) {
    return [];
  }

  if (hexBody.length === 40) {
    return [getAddress(`0x${hexBody}`)];
  }

  const found: Address[] = [];
  if (hexBody.length >= 64) {
    const minAddressValue =
      hexBody.length === 64 ? 0xffn : MIN_ABI_WORD_ADDRESS_VALUE;
    for (let offset = 0; offset + 64 <= hexBody.length; offset += 64) {
      const word = hexBody.slice(offset, offset + 64);
      if (word.startsWith('000000000000000000000000')) {
        const tail = word.slice(24);
        if (BigInt(`0x${tail}`) > minAddressValue) {
          found.push(getAddress(`0x${tail}`));
        }
      }
    }
  }

  return found;
}

function checkPayerDataIdentity(
  ctx: PaymentContext,
  policy?: GuardPolicy,
): PreflightCheck {
  const embedded = extractEmbeddedAddresses(ctx.payerData);
  const senderLower = ctx.sender.toLowerCase();
  const mismatched = embedded.filter((addr) => addr.toLowerCase() !== senderLower);

  if (mismatched.length === 0) {
    return {
      id: 'payer-data-identity',
      name: 'PayerData Identity Consistency',
      severity: 'PASS',
      passed: true,
      message:
        embedded.length === 0
          ? 'payerData carries no conflicting identity claims.'
          : `payerData identity matches ctx.sender (${ctx.sender}).`,
      details: {
        sender: ctx.sender,
        embeddedAddresses: embedded,
      },
    };
  }

  if (policy?.allowUnverifiedPayerData === true) {
    return {
      id: 'payer-data-identity',
      name: 'PayerData Identity Consistency',
      severity: 'WARN',
      passed: true,
      message: `payerData encodes address(es) [${mismatched.join(', ')}] differing from ctx.sender (${ctx.sender}), permitted by policy.allowUnverifiedPayerData.`,
      remediation:
        'Ensure the sponsor contract intentionally accepts third-party identity fields inside payerData.',
      details: {
        sender: ctx.sender,
        mismatchedAddresses: mismatched,
      },
    };
  }

  return {
    id: 'payer-data-identity',
    name: 'PayerData Identity Consistency',
    severity: 'BLOCK',
    passed: false,
    message: `Potential Boundary A identity spoof: payerData encodes [${mismatched.join(', ')}] which differs from ctx.sender (${ctx.sender}).`,
    remediation: `Clear payerData ('0x') or encode ctx.sender (${ctx.sender}) instead of another account's address.`,
    details: {
      sender: ctx.sender,
      mismatchedAddresses: mismatched,
    },
  };
}

async function checkGasSizing(
  rpc: FlightCheckRpcClient,
  sponsor: Address,
  ctx: PaymentContext,
  policy?: GuardPolicy,
): Promise<{ check: PreflightCheck; estimatedGas?: bigint; lockupRisk: boolean }> {
  const challengeDefaultMaxGas = isChallengeSponsorAddress(sponsor)
    ? PHAROS_ATLANTIC.challengeMaxGasLimitPerTx
    : undefined;
  const maxGasLimit =
    policy?.maxGasLimit ?? challengeDefaultMaxGas ?? DEFAULT_MAX_GAS_LIMIT;
  const estimateGasCap = policy?.maxGasLimit ?? challengeDefaultMaxGas;
  const maxInflationRatio =
    policy?.maxGasInflationRatio ?? DEFAULT_MAX_GAS_INFLATION_RATIO;

  const estimations = await Promise.all(
    ctx.calls.map((call) =>
      rpc.estimateGas({
        from: ctx.sender,
        to: call.to,
        data: call.data,
        value: call.value,
        ...(estimateGasCap !== undefined ? { gas: estimateGasCap } : {}),
      }),
    ),
  );

  let estimatedGas: bigint | undefined;
  let estimateError: string | undefined;
  if (ctx.calls.length > 0) {
    const failed = estimations.find((res) => !res.ok);
    if (failed && !failed.ok) {
      estimateError = failed.error;
    } else {
      estimatedGas = estimations.reduce(
        (sum, res) => sum + (res.ok ? res.gas : 0n),
        0n,
      );
    }
  }

  if (ctx.gasLimit <= 0n) {
    return {
      estimatedGas,
      lockupRisk: true,
      check: {
        id: 'gas-sizing',
        name: 'Gas Sizing & Lockup Guard',
        severity: 'BLOCK',
        passed: false,
        message: `Invalid ctx.gasLimit (${ctx.gasLimit}); gasLimit must be positive.`,
        remediation:
          'Set PaymentContext.gasLimit to a positive value sized near eth_estimateGas.',
        details: {
          gasLimit: ctx.gasLimit.toString(),
          maxGasLimit: maxGasLimit.toString(),
        },
      },
    };
  }

  if (ctx.gasLimit > maxGasLimit) {
    return {
      estimatedGas,
      lockupRisk: true,
      check: {
        id: 'gas-sizing',
        name: 'Gas Sizing & Lockup Guard',
        severity: 'BLOCK',
        passed: false,
        message: `ctx.gasLimit (${ctx.gasLimit}) exceeds policy maxGasLimit (${maxGasLimit}), risking sponsor quota lockup.`,
        remediation: `Lower PaymentContext.gasLimit below ${maxGasLimit} (or raise policy.maxGasLimit only if high-gas execution is expected).`,
        details: {
          gasLimit: ctx.gasLimit.toString(),
          maxGasLimit: maxGasLimit.toString(),
          estimatedGas: estimatedGas?.toString(),
        },
      },
    };
  }

  if (estimatedGas !== undefined && estimatedGas > 0n) {
    const inflationRatio = Number(ctx.gasLimit) / Number(estimatedGas);
    if (inflationRatio > maxInflationRatio) {
      return {
        estimatedGas,
        lockupRisk: true,
        check: {
          id: 'gas-sizing',
          name: 'Gas Sizing & Lockup Guard',
          severity: 'BLOCK',
          passed: false,
          message: `ctx.gasLimit (${ctx.gasLimit}) is ${inflationRatio.toFixed(2)}x eth_estimateGas (${estimatedGas}), exceeding the ${maxInflationRatio}x inflation cap and risking sponsor quota lockup.`,
          remediation: `Size PaymentContext.gasLimit closer to estimated gas (${estimatedGas}, e.g., ~1.2x-1.5x).`,
          details: {
            gasLimit: ctx.gasLimit.toString(),
            estimatedGas: estimatedGas.toString(),
            maxGasLimit: maxGasLimit.toString(),
            inflationRatio,
            maxInflationRatio,
          },
        },
      };
    }

    if (ctx.gasLimit < estimatedGas) {
      return {
        estimatedGas,
        lockupRisk: false,
        check: {
          id: 'gas-sizing',
          name: 'Gas Sizing & Lockup Guard',
          severity: 'BLOCK',
          passed: false,
          message: `ctx.gasLimit (${ctx.gasLimit}) is below eth_estimateGas (${estimatedGas}); execution will revert out-of-gas and risk draining sponsor quota.`,
          remediation: `Increase PaymentContext.gasLimit to at least ${estimatedGas}.`,
          details: {
            gasLimit: ctx.gasLimit.toString(),
            estimatedGas: estimatedGas.toString(),
            maxGasLimit: maxGasLimit.toString(),
          },
        },
      };
    }

    return {
      estimatedGas,
      lockupRisk: false,
      check: {
        id: 'gas-sizing',
        name: 'Gas Sizing & Lockup Guard',
        severity: 'PASS',
        passed: true,
        message: `ctx.gasLimit (${ctx.gasLimit}) is within ${maxInflationRatio}x of eth_estimateGas (${estimatedGas}) and <= maxGasLimit (${maxGasLimit}).`,
        details: {
          gasLimit: ctx.gasLimit.toString(),
          estimatedGas: estimatedGas.toString(),
          maxGasLimit: maxGasLimit.toString(),
          inflationRatio,
        },
      },
    };
  }

  if (estimateError !== undefined) {
    return {
      estimatedGas: undefined,
      lockupRisk: false,
      check: {
        id: 'gas-sizing',
        name: 'Gas Sizing & Lockup Guard',
        severity: 'WARN',
        passed: true,
        message: `ctx.gasLimit (${ctx.gasLimit}) is <= maxGasLimit (${maxGasLimit}), but eth_estimateGas failed (${estimateError}); see simulation check for revert details.`,
        details: {
          gasLimit: ctx.gasLimit.toString(),
          maxGasLimit: maxGasLimit.toString(),
          estimateError,
        },
      },
    };
  }

  return {
    estimatedGas: undefined,
    lockupRisk: false,
    check: {
      id: 'gas-sizing',
      name: 'Gas Sizing & Lockup Guard',
      severity: 'PASS',
      passed: true,
      message: `ctx.gasLimit (${ctx.gasLimit}) is <= maxGasLimit (${maxGasLimit}).`,
      details: {
        gasLimit: ctx.gasLimit.toString(),
        maxGasLimit: maxGasLimit.toString(),
      },
    },
  };
}

function decodeWillPayBool(returnData: Hex): boolean | null {
  if (!returnData || returnData === '0x') {
    return null;
  }
  try {
    const [approved] = decodeAbiParameters([{ type: 'bool' }], returnData);
    return approved;
  } catch {
    return null;
  }
}

function formatChallengeDecisionClause(
  decision: DecodedChallengeDecision | null,
): string {
  if (!decision) {
    return '';
  }
  return ` [ChallengeSponsor decision=${decision.decision}, remainingWei=${decision.remainingWei.toString()}]`;
}

function buildChallengeDecisionDetails(
  decision: DecodedChallengeDecision | null,
): Record<string, unknown> {
  if (!decision) {
    return {};
  }
  return {
    challengeDecision: decision.decision,
    challengeDecisionCode: decision.decisionCode,
    remainingWei: decision.remainingWei.toString(),
  };
}

async function checkWillPayAndTargetSim(
  rpc: FlightCheckRpcClient,
  sponsor: Address,
  ctx: PaymentContext,
): Promise<{ check: PreflightCheck; quotaRisk: QuotaRisk }> {
  const willPayData = encodeWillPayCall(ctx);
  const shouldQueryCheckPayment = !isLegacyKnownSponsor(sponsor);
  const checkPaymentData = shouldQueryCheckPayment
    ? encodeCheckPaymentCall(ctx)
    : null;
  const singleCallGas =
    ctx.calls.length === 1 && ctx.gasLimit > 0n ? { gas: ctx.gasLimit } : {};

  const checkPaymentPromise = checkPaymentData
    ? rpc
        .call({ from: ctx.sender, to: sponsor, data: checkPaymentData })
        .catch(() => ({ ok: false as const, error: 'checkPayment call failed' }))
    : Promise.resolve(null);

  const [willPayRes, checkPaymentRes, ...targetResults] = await Promise.all([
    rpc.call({ from: ctx.sender, to: sponsor, data: willPayData }),
    checkPaymentPromise,
    ...ctx.calls.map((call) =>
      rpc.call({
        from: ctx.sender,
        to: call.to,
        data: call.data,
        value: call.value,
        ...singleCallGas,
      }),
    ),
  ]);

  const challengeDecision =
    checkPaymentRes && checkPaymentRes.ok
      ? decodeChallengeDecision(checkPaymentRes.returnData)
      : null;
  const decisionClause = formatChallengeDecisionClause(challengeDecision);
  const decisionDetails = buildChallengeDecisionDetails(challengeDecision);

  const failedTargets = targetResults
    .map((res, index) => ({ index, to: ctx.calls[index]!.to, res }))
    .filter(
      (
        entry,
      ): entry is {
        index: number;
        to: Address;
        res: { ok: false; error: string; revertData?: Hex };
      } => !entry.res.ok,
    );
  const failedTargetDetails = failedTargets.map((f) => ({
    index: f.index,
    to: f.to,
    error: f.res.error,
    revertData: f.res.revertData,
  }));
  const failureSummary = failedTargets
    .map((f) => `call #${f.index} (${f.to}): ${f.res.error}`)
    .join('; ');
  const targetRevertSuffix =
    failedTargets.length > 0
      ? ` Target call reverted (${failureSummary}).`
      : '';

  if (!willPayRes.ok) {
    return {
      quotaRisk: 'SENDER_REJECTION_FEE',
      check: {
        id: 'willpay-and-target-sim',
        name: 'willPay & Target Call Simulation',
        severity: 'BLOCK',
        passed: false,
        message: `Sponsor willPay(ctx) simulation reverted on ${sponsor}: ${willPayRes.error}.${decisionClause} Broadcasting risks sender rejection fees.${targetRevertSuffix}`,
        remediation:
          failedTargets.length > 0
            ? 'Verify sponsor eligibility, gas/nonce parameters, and payerData, and fix the reverting target call arguments locally before retrying.'
            : 'Verify sponsor eligibility, gas/nonce parameters, and payerData before retrying.',
        details: {
          sponsor,
          willPayOk: false,
          error: willPayRes.error,
          revertData: willPayRes.revertData,
          ...decisionDetails,
          ...(failedTargets.length > 0
            ? { failedTargets: failedTargetDetails }
            : {}),
        },
      },
    };
  }

  const willPayApproved = decodeWillPayBool(willPayRes.returnData);
  const declinedByChallengeDecision =
    challengeDecision !== null && challengeDecision.decision !== 'Approved';

  if (willPayApproved !== true || declinedByChallengeDecision) {
    const reason =
      willPayApproved === false
        ? 'returned false'
        : declinedByChallengeDecision
          ? `declined by checkPayment (${challengeDecision.decision})`
          : `returned unparseable data (${willPayRes.returnData})`;
    return {
      quotaRisk:
        challengeDecision?.decision === 'GasLimitTooHigh'
          ? 'GAS_LOCKUP'
          : 'SENDER_REJECTION_FEE',
      check: {
        id: 'willpay-and-target-sim',
        name: 'willPay & Target Call Simulation',
        severity: 'BLOCK',
        passed: false,
        message: `Sponsor willPay(ctx) ${reason} on ${sponsor}${decisionClause}; sponsorship is declined and broadcasting risks sender rejection fees.${targetRevertSuffix}`,
        remediation:
          failedTargets.length > 0
            ? 'Confirm the sender/target/selector/gasLimit satisfy sponsor policy and quota limits, and fix the reverting target call locally.'
            : 'Confirm the target, selector, gasLimit, call.value, and sponsor remaining budget satisfy sponsor policy.',
        details: {
          sponsor,
          willPayOk: true,
          willPayApproved: willPayApproved === true && !declinedByChallengeDecision,
          returnData: willPayRes.returnData,
          ...decisionDetails,
          ...(failedTargets.length > 0
            ? { failedTargets: failedTargetDetails }
            : {}),
        },
      },
    };
  }

  if (failedTargets.length > 0) {
    return {
      quotaRisk: 'SPONSOR_REVERT_DRAIN',
      check: {
        id: 'willpay-and-target-sim',
        name: 'willPay & Target Call Simulation',
        severity: 'BLOCK',
        passed: false,
        message: `willPay(ctx) approved sponsorship${decisionClause}, BUT target eth_call reverted (${failureSummary}). Broadcasting would drain sponsor quota on-chain!`,
        remediation:
          'Fix the reverting target call arguments or contract state locally before broadcasting.',
        details: {
          sponsor,
          willPayApproved: true,
          ...decisionDetails,
          failedTargets: failedTargetDetails,
        },
      },
    };
  }

  return {
    quotaRisk: 'NONE',
    check: {
      id: 'willpay-and-target-sim',
      name: 'willPay & Target Call Simulation',
      severity: 'PASS',
      passed: true,
      message: `willPay(ctx) approved (true)${decisionClause} and all ${ctx.calls.length} target call simulation(s) succeeded.`,
      details: {
        sponsor,
        willPayApproved: true,
        ...decisionDetails,
        simulatedCalls: ctx.calls.length,
      },
    },
  };
}

function resolveQuotaRisk(
  checks: PreflightCheck[],
  simQuotaRisk: QuotaRisk,
  gasLockupRisk: boolean,
): QuotaRisk {
  const hasBlock = checks.some((c) => c.severity === 'BLOCK' || !c.passed);
  if (!hasBlock) {
    return 'NONE';
  }

  if (simQuotaRisk !== 'NONE') {
    return simQuotaRisk;
  }
  if (gasLockupRisk) {
    return 'GAS_LOCKUP';
  }

  const byId = new Map(checks.map((c) => [c.id, c]));
  if (
    byId.get('sender-activation')?.passed === false ||
    byId.get('chain-id')?.passed === false
  ) {
    return 'SENDER_REJECTION_FEE';
  }

  return 'SPONSOR_REVERT_DRAIN';
}

/**
 * Evaluates all 7 deterministic pre-broadcast checks for a Pharos Type `0x53`
 * sponsored `PaymentContext` before signing or broadcasting.
 */
export async function runPreflight(
  rpc: FlightCheckRpcClient,
  sponsor: Address,
  ctx: PaymentContext,
  policy?: GuardPolicy,
): Promise<GuardVerdict> {
  const chainCheck = checkChainId(ctx);
  const activationCheck = await checkSenderActivation(rpc, ctx.sender, policy);
  const valueCheck = checkValueIsolation(ctx, policy);
  const allowlistCheck = checkTargetSelectorAllowlist(ctx, policy);
  const payerDataCheck = checkPayerDataIdentity(ctx, policy);
  const gasResult = await checkGasSizing(rpc, sponsor, ctx, policy);
  const simResult = await checkWillPayAndTargetSim(rpc, sponsor, ctx);

  const checks: PreflightCheck[] = [
    chainCheck,
    activationCheck,
    valueCheck,
    allowlistCheck,
    payerDataCheck,
    gasResult.check,
    simResult.check,
  ];

  const blockingChecks = checks.filter((c) => c.severity === 'BLOCK' || !c.passed);
  const warningChecks = checks.filter((c) => c.severity === 'WARN');

  let verdict: GuardVerdict['verdict'] = 'ALLOW';
  let safeToBroadcast = true;
  if (blockingChecks.length > 0) {
    verdict = 'BLOCK';
    safeToBroadcast = false;
  } else if (warningChecks.length > 0) {
    verdict = 'WARN';
  }

  const estimatedQuotaRisk = resolveQuotaRisk(
    checks,
    simResult.quotaRisk,
    gasResult.lockupRisk,
  );

  let summary: string;
  if (verdict === 'BLOCK') {
    summary = `Blocked by ${blockingChecks.length} preflight check(s) (${blockingChecks.map((c) => c.id).join(', ')}): ${blockingChecks[0]!.message}`;
  } else if (verdict === 'WARN') {
    summary = `Passed with ${warningChecks.length} warning(s) (${warningChecks.map((c) => c.id).join(', ')}): ${warningChecks[0]!.message}`;
  } else {
    summary = `All 7 preflight checks passed for sender ${ctx.sender} via sponsor ${sponsor}.`;
  }

  return {
    verdict,
    safeToBroadcast,
    estimatedQuotaRisk,
    checks,
    ...(gasResult.estimatedGas !== undefined
      ? { estimatedGas: gasResult.estimatedGas }
      : {}),
    summary,
  };
}
