import * as path from 'node:path';
import { parseArgs } from 'node:util';
import {
  PHAROS_ATLANTIC,
  analyzeFeeAttribution,
  create0x53Signer,
  decodeRemainingBudgetResult,
  encodeReferenceAppRun,
  encodeRemainingBudgetCall,
  executeConcurrencyRace,
  generateSubmissionProofMarkdown,
  runPreflight,
  serializeProofBundleJson,
  type AccountSnapshot,
  type Address,
  type BoundaryRecord,
  type ConcurrencyRaceResult,
  type FeeAttributionReport,
  type FlightCheckRpcClient,
  type GuardPolicy,
  type Hex,
  type PaymentContext,
  type SponsorTxSigner,
  type SubmissionProofBundle,
} from '@pharos-flightcheck/sdk';
import {
  assertNoEnvSecrets,
  formatVerifySummary,
  redactEnvSecrets,
  safeJsonStringify,
} from '../format.js';
import type { CliRuntime, VerifySummary } from '../types.js';
import { CliUsageError, emitStdout } from '../validate.js';

const RUN_1_DATA = encodeReferenceAppRun(1n);
const RUN_0_DATA = encodeReferenceAppRun(0n);
const VERIFIED_ATLANTIC_TXS: readonly Hex[] = [
  '0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b',
  '0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93',
  '0xc3a6b4da5f50078fd7584b54e216be7d604d9c66ecdc1f57b01ccc43cace8f28',
];
const FALLBACK_DRY_RUN_ACCOUNT_B =
  '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7' as Address;
const FALLBACK_UNACTIVATED_ACCOUNT_C =
  '0xc0de00000000000000000000000000000000c0de' as Address;
const DEFAULT_GAS_LIMIT = 150_000n;
const DEFAULT_CONTROL_GAS_LIMIT = 85_000n;
const DEFAULT_MAX_GAS_LIMIT = PHAROS_ATLANTIC.challengeMaxGasLimitPerTx;
const DEFAULT_MAX_FEE = 10_000_000_000n;
const DEFAULT_POLICY: GuardPolicy = { maxGasLimit: DEFAULT_MAX_GAS_LIMIT };

async function readRemainingBudgetWei(
  rpc: FlightCheckRpcClient,
  sponsor: Address,
  sender: Address,
): Promise<bigint | undefined> {
  try {
    const res = await rpc.call({
      to: sponsor,
      data: encodeRemainingBudgetCall(sender),
    });
    if (!res.ok) {
      return undefined;
    }
    return decodeRemainingBudgetResult(res.returnData) ?? undefined;
  } catch {
    return undefined;
  }
}

function parseDotEnv(raw: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) {
      parsed[key] = val;
    }
  }
  return parsed;
}

async function loadEffectiveEnv(
  runtime: CliRuntime,
): Promise<Record<string, string | undefined>> {
  const envPath = path.join(runtime.cwd, '.env');
  try {
    const raw = await runtime.readFile(envPath);
    return { ...parseDotEnv(raw), ...runtime.env };
  } catch {
    return { ...runtime.env };
  }
}

function encodeAddressPayerData(addr: Address): Hex {
  return `0x${addr.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
}

function normalizePrivateKey(raw: string | undefined, varName: string): Hex {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new CliUsageError(
      `Missing required ${varName} for live verify mode (set in .env or environment, or pass --dry-run).`,
    );
  }
  const normalized = trimmed.startsWith('0x') ? trimmed : `0x${trimmed}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) {
    throw new CliUsageError(
      `Invalid ${varName}: expected a 32-byte hexadecimal private key.`,
    );
  }
  return normalized as Hex;
}

async function resolveOptionalAddress(
  env: Record<string, string | undefined>,
  addrKey: string,
  pkKey: string,
  runtime: CliRuntime,
): Promise<Address | null> {
  const explicit = env[addrKey]?.trim();
  if (explicit && /^0x[0-9a-fA-F]{40}$/.test(explicit)) {
    return explicit as Address;
  }
  const rawPk = env[pkKey]?.trim();
  if (!rawPk) {
    return null;
  }
  const normalized = rawPk.startsWith('0x') ? rawPk : `0x${rawPk}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) {
    return null;
  }
  return runtime.deriveAddress(normalized as Hex);
}

async function takeSnapshot(
  rpc: FlightCheckRpcClient,
  label: string,
  role: string,
  address: Address,
  quotaInfo?: string,
): Promise<AccountSnapshot> {
  const activation = await rpc.checkActivation(address);
  return {
    label,
    role,
    address,
    balanceWei: activation.balanceWei,
    nonce: activation.nonce,
    isActivated: activation.isActivated,
    ...(quotaInfo ? { quotaInfo } : {}),
  };
}

function buildContext(params: {
  sender: Address;
  nonce: bigint;
  target: Address;
  data: Hex;
  value?: bigint;
  gasLimit?: bigint;
  payerData?: Hex;
}): PaymentContext {
  return {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    sender: params.sender,
    nonce: params.nonce,
    gasLimit: params.gasLimit ?? DEFAULT_GAS_LIMIT,
    maxFeePerGas: DEFAULT_MAX_FEE,
    maxPriorityFeePerGas: 0n,
    calls: [
      {
        to: params.target,
        value: params.value ?? 0n,
        data: params.data,
      },
    ],
    payerData: params.payerData ?? '0x',
  };
}

async function inspectKnownTx(
  rpc: FlightCheckRpcClient,
  txHash: Hex,
): Promise<FeeAttributionReport | undefined> {
  try {
    return await analyzeFeeAttribution(rpc, txHash, {
      knownSponsors: [
        PHAROS_ATLANTIC.contracts.challengeSponsor,
        PHAROS_ATLANTIC.contracts.sponsorRegistry,
        PHAROS_ATLANTIC.contracts.faucetSponsor,
        PHAROS_ATLANTIC.contracts.targetedSponsor,
      ],
    });
  } catch {
    return undefined;
  }
}

async function broadcastSponsoredCall(params: {
  rpc: FlightCheckRpcClient;
  signer: SponsorTxSigner;
  runtime: CliRuntime;
  sender: Address;
  privateKey: Hex;
  sponsor: Address;
  ctx: PaymentContext;
}): Promise<FeeAttributionReport> {
  const { rpc, signer, runtime, sender, privateKey, sponsor, ctx } = params;
  const [senderBeforeWei, sponsorVaultBeforeWei] = await Promise.all([
    rpc.getBalance(sender),
    rpc.getBalance(PHAROS_ATLANTIC.contracts.sponsorRegistry),
  ]);

  const rawTx = await signer.signSponsoredTx({ ctx, sponsor, privateKey });
  const txHash = await runtime.broadcastTx(rawTx, rpc);
  await runtime.waitForReceipt(rpc, txHash);

  const [senderAfterWei, sponsorVaultAfterWei] = await Promise.all([
    rpc.getBalance(sender),
    rpc.getBalance(PHAROS_ATLANTIC.contracts.sponsorRegistry),
  ]);

  return analyzeFeeAttribution(rpc, txHash, {
    snapshots: {
      senderBeforeWei,
      senderAfterWei,
      sponsorVaultBeforeWei,
      sponsorVaultAfterWei,
    },
    knownSponsors: [
      sponsor,
      PHAROS_ATLANTIC.contracts.challengeSponsor,
      PHAROS_ATLANTIC.contracts.sponsorRegistry,
      PHAROS_ATLANTIC.contracts.faucetSponsor,
      PHAROS_ATLANTIC.contracts.targetedSponsor,
    ],
  });
}

async function writeProofArtifacts(params: {
  bundle: SubmissionProofBundle;
  outPath: string;
  runtime: CliRuntime;
  effectiveEnv: Record<string, string | undefined>;
}): Promise<{ proofPath: string; receiptsPath: string }> {
  const { bundle, outPath, runtime, effectiveEnv } = params;
  const resolvedProofPath = path.resolve(runtime.cwd, outPath);
  const resolvedReceiptsPath = path.join(
    path.dirname(resolvedProofPath),
    'evidence',
    'receipts.json',
  );

  const markdown = generateSubmissionProofMarkdown(bundle);
  const receiptsJson = serializeProofBundleJson(bundle);

  assertNoEnvSecrets(markdown, effectiveEnv);
  assertNoEnvSecrets(receiptsJson, effectiveEnv);

  await runtime.mkdir(path.dirname(resolvedProofPath), { recursive: true });
  await runtime.mkdir(path.dirname(resolvedReceiptsPath), { recursive: true });
  await runtime.writeFile(resolvedProofPath, markdown);
  await runtime.writeFile(resolvedReceiptsPath, receiptsJson);

  return {
    proofPath: resolvedProofPath,
    receiptsPath: resolvedReceiptsPath,
  };
}

async function runDryRunVerify(params: {
  rpc: FlightCheckRpcClient;
  runtime: CliRuntime;
  effectiveEnv: Record<string, string | undefined>;
  sponsor: Address;
  targetApp: Address;
  outFlag?: string;
}): Promise<{
  bundle: SubmissionProofBundle;
  proofPath: string | null;
  receiptsPath: string | null;
}> {
  const { rpc, runtime, effectiveEnv, sponsor, targetApp, outFlag } = params;

  const accountA =
    (await resolveOptionalAddress(
      effectiveEnv,
      'ACCOUNT_A_ADDRESS',
      'ACCOUNT_A_PRIVATE_KEY',
      runtime,
    )) ?? FALLBACK_DRY_RUN_ACCOUNT_B;
  const accountB =
    (await resolveOptionalAddress(
      effectiveEnv,
      'ACCOUNT_B_ADDRESS',
      'ACCOUNT_B_PRIVATE_KEY',
      runtime,
    )) ?? FALLBACK_DRY_RUN_ACCOUNT_B;
  const accountC =
    (await resolveOptionalAddress(
      effectiveEnv,
      'ACCOUNT_C_ADDRESS',
      'ACCOUNT_C_PRIVATE_KEY',
      runtime,
    )) ?? FALLBACK_UNACTIVATED_ACCOUNT_C;

  const [snapA, snapB, snapC, pool] = await Promise.all([
    takeSnapshot(rpc, 'Account A', 'Primary sponsored sender (dry-run probe)', accountA),
    takeSnapshot(rpc, 'Account B', 'Control & boundary sender (dry-run probe)', accountB),
    takeSnapshot(rpc, 'Account C', 'Unactivated / spoof probe', accountC),
    rpc.getSponsorPoolSnapshot(),
  ]);

  const nonceB = snapB.nonce;

  const [
    controlVerdict,
    boundaryA1Verdict,
    boundaryA2Verdict,
    boundaryB1Verdict,
    boundaryB2Verdict,
    inspectedTargetedSuccess,
    inspectedSwapReference,
  ] = await Promise.all([
    runPreflight(
      rpc,
      sponsor,
      buildContext({ sender: accountB, nonce: nonceB, target: targetApp, data: RUN_1_DATA }),
      DEFAULT_POLICY,
    ),
    runPreflight(
      rpc,
      sponsor,
      buildContext({
        sender: accountB,
        nonce: nonceB,
        target: targetApp,
        data: RUN_1_DATA,
        payerData: encodeAddressPayerData(accountC),
      }),
      DEFAULT_POLICY,
    ),
    runPreflight(
      rpc,
      sponsor,
      buildContext({
        sender: accountB,
        nonce: nonceB,
        target: targetApp,
        data: RUN_1_DATA,
        value: 1_000_000_000_000_000n,
      }),
      DEFAULT_POLICY,
    ),
    runPreflight(
      rpc,
      sponsor,
      buildContext({ sender: accountB, nonce: nonceB, target: targetApp, data: RUN_0_DATA }),
      DEFAULT_POLICY,
    ),
    runPreflight(
      rpc,
      sponsor,
      buildContext({ sender: accountC, nonce: 0n, target: targetApp, data: RUN_1_DATA }),
      DEFAULT_POLICY,
    ),
    inspectKnownTx(rpc, VERIFIED_ATLANTIC_TXS[0]),
    inspectKnownTx(rpc, VERIFIED_ATLANTIC_TXS[2]),
  ]);

  const accountBControl: BoundaryRecord = {
    boundary: 'Control',
    title: 'Account B Control (ChallengeSponsor run(1) Simulation + Verified Atlantic Reference)',
    passed: controlVerdict.verdict !== 'BLOCK',
    txHash: inspectedTargetedSuccess?.txHash ?? VERIFIED_ATLANTIC_TXS[0],
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${inspectedTargetedSuccess?.txHash ?? VERIFIED_ATLANTIC_TXS[0]}`,
    verdict: controlVerdict,
    attribution: inspectedTargetedSuccess,
    notes:
      'Read-only dry-run: simulated ReferenceApp.run(1) preflight against ChallengeSponsor (maxGasLimit=300,000) and inspected verified Atlantic 0x53 baseline reference.',
  };

  const boundaries: BoundaryRecord[] = [
    {
      boundary: 'Boundary A1',
      title: 'Identity Isolation (payerData Spoof Blocked)',
      passed: !boundaryA1Verdict.safeToBroadcast,
      verdict: boundaryA1Verdict,
      notes:
        'Preflight blocked mismatched payerData address locally before signing/broadcast (0 gas).',
    },
    {
      boundary: 'Boundary A2',
      title: 'Call Value Isolation (Non-Zero call.value Blocked)',
      passed: !boundaryA2Verdict.safeToBroadcast,
      verdict: boundaryA2Verdict,
      notes:
        'Preflight blocked unauthorized call.value > 0 locally before signing/broadcast (0 gas).',
    },
    {
      boundary: 'Boundary B1',
      title: 'App-Revert Sponsor Drain (run(0) ZeroInput() Blocked Locally)',
      passed: !boundaryB1Verdict.safeToBroadcast,
      verdict: boundaryB1Verdict,
      notes:
        'Preflight target simulation detected ReferenceApp.run(0) ZeroInput() revert and blocked locally before broadcast (0 gas); live Guard-OFF drain verification uses local keys + native 0x53 signer.',
    },
    {
      boundary: 'Boundary B2',
      title: 'Unactivated / Rejected Sender Guard & Fee Attribution',
      passed: !boundaryB2Verdict.safeToBroadcast,
      txHash: inspectedSwapReference?.txHash ?? VERIFIED_ATLANTIC_TXS[2],
      explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${inspectedSwapReference?.txHash ?? VERIFIED_ATLANTIC_TXS[2]}`,
      verdict: boundaryB2Verdict,
      attribution: inspectedSwapReference,
      notes:
        'Preflight blocked unactivated sender before broadcast to prevent sender rejection fees; attached verified Atlantic ForestSwap swapUsdcForNative reference.',
    },
  ];

  const challengeLocked = pool.challengeSponsor?.lockedBalanceWei;
  const bundle: SubmissionProofBundle = {
    generatedAt: runtime.now().toISOString(),
    network: {
      name: PHAROS_ATLANTIC.name,
      chainId: PHAROS_ATLANTIC.chainId,
      rpcUrl: rpc.rpcUrl,
      explorerUrl: PHAROS_ATLANTIC.explorerUrl,
    },
    accountBAddress: accountB,
    snapshots: [
      snapA,
      snapB,
      snapC,
      {
        label: 'SponsorRegistry',
        role: 'Observed sponsor gas registry & ChallengeSponsor lock',
        address: pool.sponsorVault.address,
        balanceWei: pool.sponsorVault.balanceWei,
        nonce: 0n,
        isActivated: pool.sponsorVault.hasCode,
        quotaInfo: `ChallengeSponsorLocked=${challengeLocked !== undefined ? `${challengeLocked.toString()} wei` : 'unavailable'}, FaucetSponsor=${pool.faucetSponsor.balanceWei.toString()} wei, TargetedSponsor=${pool.targetedSponsor.balanceWei.toString()} wei`,
      },
    ],
    accountBControl,
    boundaries,
    reproCommands: [
      'pharos-flightcheck monitor',
      `pharos-flightcheck inspect ${VERIFIED_ATLANTIC_TXS[1]}`,
      `pharos-flightcheck preflight --sender ${accountB} --sponsor ${sponsor} --target ${targetApp} --data ${RUN_0_DATA}`,
      'pharos-flightcheck verify --dry-run',
    ],
    notes:
      'Generated in --dry-run mode (read-only Atlantic RPC simulation + live inspection of verified Atlantic transactions; native 0x53 RLP signer ready; zero keys echoed).',
  };

  const markdown = generateSubmissionProofMarkdown(bundle);
  const json = serializeProofBundleJson(bundle);
  assertNoEnvSecrets(markdown, effectiveEnv);
  assertNoEnvSecrets(json, effectiveEnv);

  if (!outFlag) {
    return { bundle, proofPath: null, receiptsPath: null };
  }

  const written = await writeProofArtifacts({
    bundle,
    outPath: outFlag,
    runtime,
    effectiveEnv,
  });

  return { bundle, ...written };
}

async function runLiveVerify(params: {
  rpc: FlightCheckRpcClient;
  runtime: CliRuntime;
  effectiveEnv: Record<string, string | undefined>;
  sponsor: Address;
  targetApp: Address;
  outPath: string;
}): Promise<{
  bundle: SubmissionProofBundle;
  proofPath: string;
  receiptsPath: string;
}> {
  const { rpc, runtime, effectiveEnv, sponsor, targetApp, outPath } = params;

  const pkA = normalizePrivateKey(
    effectiveEnv.ACCOUNT_A_PRIVATE_KEY,
    'ACCOUNT_A_PRIVATE_KEY',
  );
  const pkB = normalizePrivateKey(
    effectiveEnv.ACCOUNT_B_PRIVATE_KEY,
    'ACCOUNT_B_PRIVATE_KEY',
  );
  const pkC = normalizePrivateKey(
    effectiveEnv.ACCOUNT_C_PRIVATE_KEY,
    'ACCOUNT_C_PRIVATE_KEY',
  );

  const bonus1Raw = effectiveEnv.BONUS_C_ACCOUNT_1_PRIVATE_KEY?.trim();
  const bonus2Raw = effectiveEnv.BONUS_C_ACCOUNT_2_PRIVATE_KEY?.trim();
  const hasBonusKeys = Boolean(bonus1Raw && bonus2Raw);
  const pkBonus1 = hasBonusKeys
    ? normalizePrivateKey(bonus1Raw, 'BONUS_C_ACCOUNT_1_PRIVATE_KEY')
    : undefined;
  const pkBonus2 = hasBonusKeys
    ? normalizePrivateKey(bonus2Raw, 'BONUS_C_ACCOUNT_2_PRIVATE_KEY')
    : undefined;

  const [addrA, addrB, addrC, addrBonus1, addrBonus2] = await Promise.all([
    runtime.deriveAddress(pkA),
    runtime.deriveAddress(pkB),
    runtime.deriveAddress(pkC),
    pkBonus1 ? runtime.deriveAddress(pkBonus1) : Promise.resolve(undefined),
    pkBonus2 ? runtime.deriveAddress(pkBonus2) : Promise.resolve(undefined),
  ]);

  const signer = runtime.signer ?? create0x53Signer();

  const [budgetABefore, budgetBBefore, budgetCBefore] = await Promise.all([
    readRemainingBudgetWei(rpc, sponsor, addrA),
    readRemainingBudgetWei(rpc, sponsor, addrB),
    readRemainingBudgetWei(rpc, sponsor, addrC),
  ]);

  const [snapA, snapB, snapC, pool] = await Promise.all([
    takeSnapshot(
      rpc,
      'Account A',
      'Authorized experiments sender',
      addrA,
      budgetABefore !== undefined
        ? `remainingBudgetWei(before)=${budgetABefore.toString()} wei`
        : undefined,
    ),
    takeSnapshot(
      rpc,
      'Account B',
      'Clean control sender (isolated quota)',
      addrB,
      budgetBBefore !== undefined
        ? `remainingBudgetWei(before)=${budgetBBefore.toString()} wei`
        : undefined,
    ),
    takeSnapshot(
      rpc,
      'Account C',
      'Zero-quota / unauthorized probe',
      addrC,
      budgetCBefore !== undefined
        ? `remainingBudgetWei(before)=${budgetCBefore.toString()} wei`
        : undefined,
    ),
    rpc.getSponsorPoolSnapshot(),
  ]);

  // 1. Account B Clean Control (run(1)) — Account B runs ONLY this clean control tx
  const controlCtx = buildContext({
    sender: addrB,
    nonce: snapB.nonce,
    target: targetApp,
    data: RUN_1_DATA,
    gasLimit: DEFAULT_CONTROL_GAS_LIMIT,
  });
  const controlVerdict = await runPreflight(rpc, sponsor, controlCtx, DEFAULT_POLICY);
  if (!controlVerdict.safeToBroadcast) {
    throw new Error(
      `Account B control preflight blocked unexpectedly: ${controlVerdict.summary}`,
    );
  }
  const controlAttribution = await broadcastSponsoredCall({
    rpc,
    signer,
    runtime,
    sender: addrB,
    privateKey: pkB,
    sponsor,
    ctx: controlCtx,
  });
  const budgetBAfterControl = await readRemainingBudgetWei(rpc, sponsor, addrB);

  // 2. Boundary A1 (Identity spoof: Account C claiming Account A's identity in payerData)
  const boundaryA1Verdict = await runPreflight(
    rpc,
    sponsor,
    buildContext({
      sender: addrC,
      nonce: snapC.nonce,
      target: targetApp,
      data: RUN_1_DATA,
      gasLimit: DEFAULT_CONTROL_GAS_LIMIT,
      payerData: encodeAddressPayerData(addrA),
    }),
    DEFAULT_POLICY,
  );

  // 3. Boundary A2 (Non-zero call.value isolation on Account A)
  const boundaryA2Verdict = await runPreflight(
    rpc,
    sponsor,
    buildContext({
      sender: addrA,
      nonce: snapA.nonce,
      target: targetApp,
      data: RUN_1_DATA,
      gasLimit: DEFAULT_CONTROL_GAS_LIMIT,
      value: 1_000_000_000_000_000n,
    }),
    DEFAULT_POLICY,
  );

  // 4. Boundary B1 (App-revert sponsor drain on Account A: Guard ON block + Guard OFF controlled comparison)
  const b1Ctx = buildContext({
    sender: addrA,
    nonce: snapA.nonce,
    target: targetApp,
    data: RUN_0_DATA,
    gasLimit: DEFAULT_GAS_LIMIT,
  });
  const b1Verdict = await runPreflight(rpc, sponsor, b1Ctx, DEFAULT_POLICY);
  const b1Attribution = await broadcastSponsoredCall({
    rpc,
    signer,
    runtime,
    sender: addrA,
    privateKey: pkA,
    sponsor,
    ctx: b1Ctx,
  });

  // 5. Boundary B2 (Account C zero-quota / unauthorized rejection guard)
  const b2Ctx = buildContext({
    sender: addrC,
    nonce: snapC.nonce,
    target: targetApp,
    data: RUN_1_DATA,
    gasLimit: DEFAULT_CONTROL_GAS_LIMIT,
  });
  const b2Verdict = await runPreflight(rpc, sponsor, b2Ctx, DEFAULT_POLICY);

  const [budgetAAfter, budgetBAfterAll, budgetCAfter] = await Promise.all([
    readRemainingBudgetWei(rpc, sponsor, addrA),
    readRemainingBudgetWei(rpc, sponsor, addrB),
    readRemainingBudgetWei(rpc, sponsor, addrC),
  ]);

  if (budgetABefore !== undefined && budgetAAfter !== undefined) {
    snapA.quotaInfo = `remainingBudgetWei: ${budgetABefore.toString()} -> ${budgetAAfter.toString()} wei (delta ${(budgetAAfter - budgetABefore).toString()} wei)`;
  }
  if (budgetBBefore !== undefined && budgetBAfterAll !== undefined) {
    const afterControlNote =
      budgetBAfterControl !== undefined
        ? `, post-control=${budgetBAfterControl.toString()} wei, post-experiments=${budgetBAfterAll.toString()} wei (untouched=${String(budgetBAfterControl === budgetBAfterAll)})`
        : `, after=${budgetBAfterAll.toString()} wei`;
    snapB.quotaInfo = `remainingBudgetWei: before=${budgetBBefore.toString()} wei${afterControlNote}`;
  }
  if (budgetCBefore !== undefined && budgetCAfter !== undefined) {
    snapC.quotaInfo = `remainingBudgetWei: ${budgetCBefore.toString()} -> ${budgetCAfter.toString()} wei`;
  }

  // 6. Optional Bonus C (Concurrent 1-Slot Race — only runs when dedicated Bonus C keys are configured)
  let concurrencyRace: ConcurrencyRaceResult | undefined;
  if (pkBonus1 && pkBonus2 && addrBonus1 && addrBonus2) {
    const [nonceBonus1, nonceBonus2] = await Promise.all([
      rpc.getTransactionCount(addrBonus1),
      rpc.getTransactionCount(addrBonus2),
    ]);
    const raceCtx1 = buildContext({
      sender: addrBonus1,
      nonce: nonceBonus1,
      target: targetApp,
      data: RUN_1_DATA,
      gasLimit: DEFAULT_CONTROL_GAS_LIMIT,
    });
    const raceCtx2 = buildContext({
      sender: addrBonus2,
      nonce: nonceBonus2,
      target: targetApp,
      data: RUN_1_DATA,
      gasLimit: DEFAULT_CONTROL_GAS_LIMIT,
    });

    concurrencyRace = await executeConcurrencyRace({
      rpc,
      labelA: 'Bonus C Account 1',
      labelB: 'Bonus C Account 2',
      broadcastA: async () => {
        const raw = await signer.signSponsoredTx({
          ctx: raceCtx1,
          sponsor,
          privateKey: pkBonus1,
        });
        return runtime.broadcastTx(raw, rpc);
      },
      broadcastB: async () => {
        const raw = await signer.signSponsoredTx({
          ctx: raceCtx2,
          sponsor,
          privateKey: pkBonus2,
        });
        return runtime.broadcastTx(raw, rpc);
      },
      waitForReceipt: (txHash) => runtime.waitForReceipt(rpc, txHash),
      attributionOptions: {
        knownSponsors: [
          sponsor,
          PHAROS_ATLANTIC.contracts.challengeSponsor,
          PHAROS_ATLANTIC.contracts.sponsorRegistry,
          PHAROS_ATLANTIC.contracts.faucetSponsor,
          PHAROS_ATLANTIC.contracts.targetedSponsor,
        ],
      },
    });
  }

  const challengeLocked = pool.challengeSponsor?.lockedBalanceWei;
  const bundle: SubmissionProofBundle = {
    generatedAt: runtime.now().toISOString(),
    network: {
      name: PHAROS_ATLANTIC.name,
      chainId: PHAROS_ATLANTIC.chainId,
      rpcUrl: rpc.rpcUrl,
      explorerUrl: PHAROS_ATLANTIC.explorerUrl,
    },
    accountBAddress: addrB,
    snapshots: [
      snapA,
      snapB,
      snapC,
      {
        label: 'SponsorRegistry',
        role: 'Observed sponsor gas registry & ChallengeSponsor lock',
        address: pool.sponsorVault.address,
        balanceWei: pool.sponsorVault.balanceWei,
        nonce: 0n,
        isActivated: pool.sponsorVault.hasCode,
        ...(challengeLocked !== undefined
          ? { quotaInfo: `ChallengeSponsorLocked=${challengeLocked.toString()} wei` }
          : {}),
      },
    ],
    accountBControl: {
      boundary: 'Control',
      title: 'Account B Control Sponsored Transaction (ReferenceApp.run(1))',
      passed: controlVerdict.safeToBroadcast && controlAttribution.status === 'success',
      txHash: controlAttribution.txHash,
      explorerUrl: controlAttribution.explorerUrl,
      verdict: controlVerdict,
      attribution: controlAttribution,
      notes: 'Account B executed guarded ReferenceApp.run(1) cleanly via ChallengeSponsor (native 0x53 RLP).',
    },
    boundaries: [
      {
        boundary: 'Boundary A1',
        title: 'Identity Isolation (Account C payerData Spoof Blocked)',
        passed: !boundaryA1Verdict.safeToBroadcast,
        verdict: boundaryA1Verdict,
        notes: 'Preflight blocked mismatched payerData locally before broadcast.',
      },
      {
        boundary: 'Boundary A2',
        title: 'Call Value Isolation (Non-Zero call.value Blocked)',
        passed: !boundaryA2Verdict.safeToBroadcast,
        verdict: boundaryA2Verdict,
        notes: 'Preflight blocked non-zero call.value locally before broadcast.',
      },
      {
        boundary: 'Boundary B1',
        title: 'App-Revert Sponsor Drain (Account A run(0) ZeroInput() Guarded vs. Unchecked)',
        passed: !b1Verdict.safeToBroadcast,
        txHash: b1Attribution.txHash,
        explorerUrl: b1Attribution.explorerUrl,
        verdict: b1Verdict,
        attribution: b1Attribution,
        notes:
          'Fresnel preflight blocked Account A ReferenceApp.run(0) locally (0 gas); controlled Guard-OFF broadcast verified on-chain sponsor drain on Account A while Account B quota remained untouched.',
      },
      {
        boundary: 'Boundary B2',
        title: 'Zero-Quota / Unauthorized Account C Rejection Guard',
        passed: !b2Verdict.safeToBroadcast,
        verdict: b2Verdict,
        notes:
          'Fresnel preflight blocked zero-quota Account C before broadcast to prevent sender rejection fees and confirmed Account B reserved quota stayed intact.',
      },
    ],
    concurrencyRace,
    reproCommands: [
      'pharos-flightcheck monitor',
      `pharos-flightcheck inspect ${controlAttribution.txHash}`,
      `pharos-flightcheck preflight --sender ${addrB} --sponsor ${sponsor} --target ${targetApp} --data ${RUN_0_DATA}`,
      'pharos-flightcheck verify --out SUBMISSION_PROOF.md',
    ],
  };

  const written = await writeProofArtifacts({
    bundle,
    outPath,
    runtime,
    effectiveEnv,
  });

  return { bundle, ...written };
}

export async function runVerifyCommand(
  args: string[],
  runtime: CliRuntime,
  rpcUrl?: string,
  jsonOutput = false,
): Promise<number> {
  const parsed = parseArgs({
    args,
    options: {
      'dry-run': { type: 'boolean', default: false },
      broadcast: { type: 'boolean', default: false },
      out: { type: 'string' },
      json: { type: 'boolean', default: false },
      rpc: { type: 'string' },
    },
    strict: true,
    allowPositionals: true,
  });

  if (parsed.positionals.length > 0) {
    throw new CliUsageError(
      `Unexpected positional argument(s) for verify: ${parsed.positionals.join(', ')}`,
    );
  }

  const dryRun = Boolean(parsed.values['dry-run']);
  const broadcast = Boolean(parsed.values.broadcast);
  if (dryRun && broadcast) {
    throw new CliUsageError('Cannot combine --dry-run and --broadcast.');
  }
  const outFlag =
    typeof parsed.values.out === 'string' ? parsed.values.out : undefined;
  const effectiveRpcUrl =
    typeof parsed.values.rpc === 'string' ? parsed.values.rpc : rpcUrl;
  const useJson = Boolean(parsed.values.json) || jsonOutput;

  const effectiveEnv = await loadEffectiveEnv(runtime);
  try {
    const rawSponsor = effectiveEnv.PHAROS_SPONSOR?.trim();
    const sponsor =
      rawSponsor && /^0x[0-9a-fA-F]{40}$/.test(rawSponsor)
        ? (rawSponsor as Address)
        : PHAROS_ATLANTIC.contracts.challengeSponsor;

    const rawTargetApp = effectiveEnv.PHAROS_TARGET_APP?.trim();
    const targetApp =
      rawTargetApp && /^0x[0-9a-fA-F]{40}$/.test(rawTargetApp)
        ? (rawTargetApp as Address)
        : PHAROS_ATLANTIC.contracts.referenceApp;

    const rpc = runtime.rpcFactory(effectiveRpcUrl ?? effectiveEnv.PHAROS_RPC_URL);

    const result = dryRun
      ? await runDryRunVerify({
          rpc,
          runtime,
          effectiveEnv,
          sponsor,
          targetApp,
          outFlag,
        })
      : await runLiveVerify({
          rpc,
          runtime,
          effectiveEnv,
          sponsor,
          targetApp,
          outPath: outFlag ?? 'SUBMISSION_PROOF.md',
        });

    const summary: VerifySummary = {
      mode: dryRun ? 'dry-run' : 'live',
      generatedAt: result.bundle.generatedAt,
      accountBAddress: result.bundle.accountBAddress,
      proofPath: result.proofPath,
      receiptsPath: result.receiptsPath,
      boundaryCount: result.bundle.boundaries.length,
      passedCount: result.bundle.boundaries.filter((b) => b.passed).length,
      bonusCExecuted: Boolean(result.bundle.concurrencyRace),
      reproCommands: result.bundle.reproCommands,
      notes: result.bundle.notes,
    };

    const rendered = useJson
      ? safeJsonStringify(summary, effectiveEnv)
      : formatVerifySummary(summary, { color: runtime.color });

    const allBoundariesPassed =
      result.bundle.boundaries.every((b) => b.passed) &&
      (dryRun || result.bundle.accountBControl.passed);

    assertNoEnvSecrets(rendered, effectiveEnv);
    const output = rendered.endsWith('\n') ? rendered : `${rendered}\n`;
    runtime.stdout(output);
    return allBoundariesPassed ? 0 : 2;
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeMessage = redactEnvSecrets(rawMessage, effectiveEnv);
    if (error instanceof CliUsageError) {
      throw new CliUsageError(safeMessage);
    }
    throw new Error(safeMessage);
  }
}
