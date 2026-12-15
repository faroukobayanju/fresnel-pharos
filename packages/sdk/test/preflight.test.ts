import { describe, expect, it } from 'vitest';
import { encodeAbiParameters } from 'viem';
import {
  encodeCheckPaymentCall,
  encodeReferenceAppRun,
  encodeWillPayCall,
} from '../src/abi.js';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import { runPreflight } from '../src/preflight.js';
import { FlightCheckRpcClient, toRpcHex } from '../src/rpc.js';
import type { Address, GuardPolicy, Hex, PaymentContext } from '../src/types.js';

const ACCOUNT_A: Address = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
const ACCOUNT_C: Address = '0xc3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3';
const SPONSOR: Address = PHAROS_ATLANTIC.contracts.targetedSponsor;
const REFERENCE_APP: Address = PHAROS_ATLANTIC.contracts.defaultReferenceApp;

const MINT_5_DATA: Hex =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000005';
const MINT_0_DATA: Hex =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000000';

const BOOL_TRUE: Hex =
  '0x0000000000000000000000000000000000000000000000000000000000000001';
const BOOL_FALSE: Hex =
  '0x0000000000000000000000000000000000000000000000000000000000000000';

function makeContext(overrides: Partial<PaymentContext> = {}): PaymentContext {
  return {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    sender: ACCOUNT_A,
    nonce: 1n,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    maxPriorityFeePerGas: 0n,
    calls: [
      {
        to: REFERENCE_APP,
        value: 0n,
        data: MINT_5_DATA,
      },
    ],
    payerData: '0x',
    ...overrides,
  };
}

interface MockRpcConfig {
  nonce?: bigint;
  balanceWei?: bigint;
  willPayResult?: { ok: true; returnData: Hex } | { ok: false; message: string; data?: Hex };
  targetCallResult?: { ok: true; returnData: Hex } | { ok: false; message: string; data?: Hex };
  estimateGasResult?: { ok: true; gas: bigint } | { ok: false; message: string };
}

function createMockRpc(config: MockRpcConfig = {}): {
  rpc: FlightCheckRpcClient;
  calls: Array<{ method: string; params: unknown[] }>;
} {
  const calls: Array<{ method: string; params: unknown[] }> = [];
  const nonce = config.nonce ?? 1n;
  const balanceWei = config.balanceWei ?? 100_000_000_000_000_000n;
  const willPayResult = config.willPayResult ?? { ok: true, returnData: BOOL_TRUE };
  const targetCallResult = config.targetCallResult ?? { ok: true, returnData: '0x' };
  const estimateGasResult = config.estimateGasResult ?? { ok: true, gas: 70_000n };

  const rpc = new FlightCheckRpcClient({
    rpcUrl: 'https://mock-rpc.local',
    maxRetries: 0,
    fetchFn: async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
        params: unknown[];
      };
      calls.push({ method: payload.method, params: payload.params });

      const respond = (result: unknown) =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });

      const respondErr = (message: string, data?: Hex) =>
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: payload.id,
            error: { code: -32000, message, data },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );

      if (payload.method === 'eth_getTransactionCount') {
        return respond(toRpcHex(nonce));
      }
      if (payload.method === 'eth_getBalance') {
        return respond(toRpcHex(balanceWei));
      }
      if (payload.method === 'eth_estimateGas') {
        if (!estimateGasResult.ok) {
          return respondErr(estimateGasResult.message);
        }
        return respond(toRpcHex(estimateGasResult.gas));
      }
      if (payload.method === 'eth_call') {
        const txObj = payload.params[0] as { to?: string; data?: string };
        if (txObj.to?.toLowerCase() === SPONSOR.toLowerCase()) {
          if (!willPayResult.ok) {
            return respondErr(willPayResult.message, willPayResult.data);
          }
          return respond(willPayResult.returnData);
        }
        if (!targetCallResult.ok) {
          return respondErr(targetCallResult.message, targetCallResult.data);
        }
        return respond(targetCallResult.returnData);
      }

      throw new Error(`Unexpected RPC method: ${payload.method}`);
    },
  });

  return { rpc, calls };
}

describe('runPreflight 0x53 preflight firewall', () => {
  it('allows a valid mint(5) call with activated sender, willPay=true, passing target eth_call, and safe gas', async () => {
    const ctx = makeContext();
    const { rpc, calls } = createMockRpc({
      nonce: 2n,
      balanceWei: 500_000_000_000_000_000n,
      estimateGasResult: { ok: true, gas: 65_000n },
    });

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('ALLOW');
    expect(verdict.safeToBroadcast).toBe(true);
    expect(verdict.estimatedQuotaRisk).toBe('NONE');
    expect(verdict.estimatedGas).toBe(65_000n);
    expect(verdict.checks.map((c) => c.id)).toEqual([
      'chain-id',
      'sender-activation',
      'value-isolation',
      'target-selector-allowlist',
      'payer-data-identity',
      'gas-sizing',
      'willpay-and-target-sim',
    ]);
    expect(verdict.checks.every((c) => c.passed && c.severity === 'PASS')).toBe(true);

    const willPayCall = calls.find(
      (c) =>
        c.method === 'eth_call' &&
        (c.params[0] as { to?: string }).to?.toLowerCase() === SPONSOR.toLowerCase(),
    );
    expect(willPayCall).toBeDefined();
    expect((willPayCall!.params[0] as { data?: string }).data).toBe(encodeWillPayCall(ctx));
  });

  it('blocks app-level revert (mint(0) reverts while willPay returns true) as SPONSOR_REVERT_DRAIN', async () => {
    const ctx = makeContext({
      calls: [{ to: REFERENCE_APP, value: 0n, data: MINT_0_DATA }],
    });
    const { rpc } = createMockRpc({
      willPayResult: { ok: true, returnData: BOOL_TRUE },
      targetCallResult: {
        ok: false,
        message: 'execution reverted: MintAmountZero()',
        data: '0x08c379a0',
      },
      estimateGasResult: { ok: false, message: 'execution reverted: MintAmountZero()' },
    });

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.safeToBroadcast).toBe(false);
    expect(verdict.estimatedQuotaRisk).toBe('SPONSOR_REVERT_DRAIN');
    const simCheck = verdict.checks.find((c) => c.id === 'willpay-and-target-sim');
    expect(simCheck?.passed).toBe(false);
    expect(simCheck?.severity).toBe('BLOCK');
    expect(simCheck?.remediation).toBeTruthy();
  });

  it('blocks when willPay returns false as SENDER_REJECTION_FEE', async () => {
    const ctx = makeContext();
    const { rpc } = createMockRpc({
      willPayResult: { ok: true, returnData: BOOL_FALSE },
      targetCallResult: { ok: true, returnData: '0x' },
    });

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.safeToBroadcast).toBe(false);
    expect(verdict.estimatedQuotaRisk).toBe('SENDER_REJECTION_FEE');
    const simCheck = verdict.checks.find((c) => c.id === 'willpay-and-target-sim');
    expect(simCheck?.passed).toBe(false);
  });

  it('blocks Account C spoofing Account A identity inside ABI-encoded or raw payerData', async () => {
    const spoofed32ByteWord = encodeAbiParameters([{ type: 'address' }], [ACCOUNT_A]);
    const ctxAbiSpoof = makeContext({
      sender: ACCOUNT_C,
      payerData: spoofed32ByteWord,
    });
    const { rpc } = createMockRpc();

    const verdictAbi = await runPreflight(rpc, SPONSOR, ctxAbiSpoof);
    expect(verdictAbi.verdict).toBe('BLOCK');
    expect(verdictAbi.safeToBroadcast).toBe(false);
    const idCheckAbi = verdictAbi.checks.find((c) => c.id === 'payer-data-identity');
    expect(idCheckAbi?.passed).toBe(false);
    expect(idCheckAbi?.severity).toBe('BLOCK');

    // Also catches 20-byte raw address spoofing regardless of hex casing
    const ctxRawSpoof = makeContext({
      sender: ACCOUNT_C,
      payerData: ACCOUNT_A.toUpperCase().replace('0X', '0x') as Hex,
    });
    const verdictRaw = await runPreflight(rpc, SPONSOR, ctxRawSpoof);
    expect(verdictRaw.verdict).toBe('BLOCK');
    expect(verdictRaw.checks.find((c) => c.id === 'payer-data-identity')?.passed).toBe(false);

    // Matching sender address in payerData + harmless uint256 parameter must pass
    const legitimatePayerData = encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }],
      [ACCOUNT_A, 10_000_000_000n],
    );
    const ctxValid = makeContext({
      sender: ACCOUNT_A,
      payerData: legitimatePayerData,
    });
    const verdictValid = await runPreflight(rpc, SPONSOR, ctxValid);
    expect(verdictValid.verdict).toBe('ALLOW');
    expect(verdictValid.checks.find((c) => c.id === 'payer-data-identity')?.passed).toBe(true);

    // Single-word ABI address <= 0xffffffffffffn (e.g. 0x0000...0000c0de) must still be caught
    const lowValueAddressWord =
      '0x000000000000000000000000000000000000000000000000000000000000c0de' as Hex;
    const ctxLowWordSpoof = makeContext({
      sender: ACCOUNT_A,
      payerData: lowValueAddressWord,
    });
    const verdictLowWord = await runPreflight(rpc, SPONSOR, ctxLowWordSpoof);
    expect(verdictLowWord.verdict).toBe('BLOCK');
    expect(verdictLowWord.safeToBroadcast).toBe(false);
    const idCheckLowWord = verdictLowWord.checks.find(
      (c) => c.id === 'payer-data-identity',
    );
    expect(idCheckLowWord?.severity).toBe('BLOCK');
    expect(idCheckLowWord?.passed).toBe(false);
  });

  it('blocks out-of-gas gasLimit < estimatedGas as SPONSOR_REVERT_DRAIN and passes gas to single-call eth_call', async () => {
    const ctx = makeContext({ gasLimit: 50_000n });
    const { rpc, calls } = createMockRpc({
      estimateGasResult: { ok: true, gas: 120_000n },
      willPayResult: { ok: true, returnData: BOOL_TRUE },
      targetCallResult: { ok: true, returnData: '0x' },
    });

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.safeToBroadcast).toBe(false);
    expect(verdict.estimatedQuotaRisk).toBe('SPONSOR_REVERT_DRAIN');
    const gasCheck = verdict.checks.find((c) => c.id === 'gas-sizing');
    expect(gasCheck?.severity).toBe('BLOCK');
    expect(gasCheck?.passed).toBe(false);

    const targetEthCall = calls.find(
      (c) =>
        c.method === 'eth_call' &&
        (c.params[0] as { to?: string }).to?.toLowerCase() === REFERENCE_APP.toLowerCase(),
    );
    expect(targetEthCall).toBeDefined();
    expect((targetEthCall!.params[0] as { gas?: string }).gas).toBe(toRpcHex(50_000n));
  });

  it('surfaces both willPay=false and target call revert details in Check 7', async () => {
    const ctx = makeContext({
      calls: [{ to: REFERENCE_APP, value: 0n, data: MINT_0_DATA }],
    });
    const { rpc } = createMockRpc({
      willPayResult: { ok: true, returnData: BOOL_FALSE },
      targetCallResult: {
        ok: false,
        message: 'execution reverted: MintAmountZero()',
        data: '0x08c379a0',
      },
      estimateGasResult: { ok: false, message: 'execution reverted: MintAmountZero()' },
    });

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.safeToBroadcast).toBe(false);
    const simCheck = verdict.checks.find((c) => c.id === 'willpay-and-target-sim');
    expect(simCheck?.passed).toBe(false);
    expect(simCheck?.severity).toBe('BLOCK');
    expect(simCheck?.message).toMatch(/willPay/i);
    expect(simCheck?.message).toMatch(/false/i);
    expect(simCheck?.message).toMatch(/target call reverted/i);
    expect(simCheck?.message).toContain('MintAmountZero()');
    expect(simCheck?.details).toMatchObject({
      willPayApproved: false,
      failedTargets: [
        expect.objectContaining({
          index: 0,
          to: REFERENCE_APP,
          error: 'execution reverted: MintAmountZero()',
        }),
      ],
    });
  });

  it('blocks inflated gasLimit exceeding policy.maxGasLimit or >3x estimateGas as GAS_LOCKUP', async () => {
    // Exceeds default 500_000n cap
    const ctxOverCap = makeContext({ gasLimit: 750_000n });
    const { rpc: rpc1 } = createMockRpc({
      estimateGasResult: { ok: true, gas: 300_000n },
    });
    const verdictCap = await runPreflight(rpc1, SPONSOR, ctxOverCap);
    expect(verdictCap.verdict).toBe('BLOCK');
    expect(verdictCap.safeToBroadcast).toBe(false);
    expect(verdictCap.estimatedQuotaRisk).toBe('GAS_LOCKUP');
    expect(verdictCap.checks.find((c) => c.id === 'gas-sizing')?.passed).toBe(false);

    // Within 500_000n cap, but >3x estimateGas (400_000 > 3 * 50_000)
    const ctxInflated = makeContext({ gasLimit: 400_000n });
    const { rpc: rpc2 } = createMockRpc({
      estimateGasResult: { ok: true, gas: 50_000n },
    });
    const verdictInflation = await runPreflight(rpc2, SPONSOR, ctxInflated);
    expect(verdictInflation.verdict).toBe('BLOCK');
    expect(verdictInflation.safeToBroadcast).toBe(false);
    expect(verdictInflation.estimatedQuotaRisk).toBe('GAS_LOCKUP');
    expect(verdictInflation.checks.find((c) => c.id === 'gas-sizing')?.passed).toBe(false);

    // Custom policy.maxGasLimit still enforced
    const { rpc: rpc3 } = createMockRpc({
      estimateGasResult: { ok: true, gas: 100_000n },
    });
    const verdictCustomCap = await runPreflight(rpc3, SPONSOR, makeContext({ gasLimit: 250_000n }), {
      maxGasLimit: 200_000n,
    });
    expect(verdictCustomCap.verdict).toBe('BLOCK');
    expect(verdictCustomCap.estimatedQuotaRisk).toBe('GAS_LOCKUP');
  });

  it('blocks unauthorized nonzero call.value and disallowed target/selector', async () => {
    const ctxNonZeroValue = makeContext({
      calls: [{ to: REFERENCE_APP, value: 1_000_000_000_000_000n, data: MINT_5_DATA }],
    });
    const { rpc: rpc1 } = createMockRpc();
    const verdictValue = await runPreflight(rpc1, SPONSOR, ctxNonZeroValue);
    expect(verdictValue.verdict).toBe('BLOCK');
    expect(verdictValue.safeToBroadcast).toBe(false);
    expect(verdictValue.checks.find((c) => c.id === 'value-isolation')?.passed).toBe(false);

    // Allowed when policy.allowNonZeroValue === true
    const { rpc: rpc2 } = createMockRpc();
    const verdictValueAllowed = await runPreflight(rpc2, SPONSOR, ctxNonZeroValue, {
      allowNonZeroValue: true,
    });
    expect(verdictValueAllowed.checks.find((c) => c.id === 'value-isolation')?.passed).toBe(true);

    // Disallowed target
    const policy: GuardPolicy = {
      allowedTargets: ['0x9999999999999999999999999999999999999999'],
      allowedSelectors: ['0xa0712d68'],
    };
    const { rpc: rpc3 } = createMockRpc();
    const verdictTarget = await runPreflight(rpc3, SPONSOR, makeContext(), policy);
    expect(verdictTarget.verdict).toBe('BLOCK');
    expect(
      verdictTarget.checks.find((c) => c.id === 'target-selector-allowlist')?.passed,
    ).toBe(false);

    // Disallowed selector
    const { rpc: rpc4 } = createMockRpc();
    const verdictSelector = await runPreflight(rpc4, SPONSOR, makeContext(), {
      allowedTargets: [REFERENCE_APP],
      allowedSelectors: ['0xdeadbeef'],
    });
    expect(verdictSelector.verdict).toBe('BLOCK');
    expect(
      verdictSelector.checks.find((c) => c.id === 'target-selector-allowlist')?.passed,
    ).toBe(false);
  });

  it('blocks unactivated sender (nonce === 0n, balanceWei === 0n) on sender-activation', async () => {
    const ctx = makeContext();
    const { rpc } = createMockRpc({
      nonce: 0n,
      balanceWei: 0n,
    });

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.safeToBroadcast).toBe(false);
    const activationCheck = verdict.checks.find((c) => c.id === 'sender-activation');
    expect(activationCheck?.passed).toBe(false);
    expect(activationCheck?.severity).toBe('BLOCK');
    expect(activationCheck?.remediation).toBeTruthy();
  });

  it('blocks wrong chainId on chain-id check', async () => {
    const ctx = makeContext({ chainId: 1n });
    const { rpc } = createMockRpc();

    const verdict = await runPreflight(rpc, SPONSOR, ctx);

    expect(verdict.verdict).toBe('BLOCK');
    expect(verdict.safeToBroadcast).toBe(false);
    expect(verdict.checks[0]?.id).toBe('chain-id');
    expect(verdict.checks[0]?.passed).toBe(false);
  });

  it('caps eth_estimateGas with policy.maxGasLimit and surfaces ChallengeSponsor checkPayment Decision + remainingWei', async () => {
    const challengeSponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
    const referenceApp = PHAROS_ATLANTIC.contracts.referenceApp;
    const remainingWei = 410_000_000_000_000_000_000n;
    const checkPaymentSelector = encodeCheckPaymentCall(makeContext()).slice(0, 10).toLowerCase();
    const seenEstimateGasParams: Array<{ gas?: string }> = [];

    let decisionCode = 0; // Approved
    let willPayOk = true;

    const rpc = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRetries: 0,
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: unknown[];
        };
        const respond = (result: unknown) =>
          new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });

        if (payload.method === 'eth_getTransactionCount') return respond(toRpcHex(3n));
        if (payload.method === 'eth_getBalance') return respond(toRpcHex(100_000_000_000_000_000n));
        if (payload.method === 'eth_estimateGas') {
          seenEstimateGasParams.push(payload.params[0] as { gas?: string });
          return respond(toRpcHex(68_000n));
        }
        if (payload.method === 'eth_call') {
          const txObj = payload.params[0] as { to?: string; data?: string };
          if (txObj.to?.toLowerCase() === challengeSponsor.toLowerCase()) {
            if (txObj.data?.slice(0, 10).toLowerCase() === checkPaymentSelector) {
              return respond(
                encodeAbiParameters(
                  [{ type: 'uint8' }, { type: 'uint256' }],
                  [decisionCode, remainingWei],
                ),
              );
            }
            return respond(willPayOk ? BOOL_TRUE : BOOL_FALSE);
          }
          return respond('0x0000000000000000000000000000000000000000000000000000000000000001');
        }
        throw new Error(`Unexpected method ${payload.method}`);
      },
    });

    const ctx = makeContext({
      gasLimit: 150_000n,
      calls: [{ to: referenceApp, value: 0n, data: encodeReferenceAppRun(1n) }],
    });

    const allowVerdict = await runPreflight(rpc, challengeSponsor, ctx, {
      maxGasLimit: 300_000n,
    });
    expect(allowVerdict.verdict).toBe('ALLOW');
    expect(seenEstimateGasParams[0]?.gas).toBe(toRpcHex(300_000n));
    const allowSim = allowVerdict.checks.find((c) => c.id === 'willpay-and-target-sim');
    expect(allowSim?.message).toContain('Approved');
    expect(allowSim?.message).toContain(remainingWei.toString());
    expect(allowSim?.details).toMatchObject({
      challengeDecision: 'Approved',
      challengeDecisionCode: 0,
      remainingWei: remainingWei.toString(),
    });

    decisionCode = 7; // WrongSelector
    willPayOk = false;
    const declinedVerdict = await runPreflight(rpc, challengeSponsor, ctx);
    expect(declinedVerdict.verdict).toBe('BLOCK');
    const declinedSim = declinedVerdict.checks.find(
      (c) => c.id === 'willpay-and-target-sim',
    );
    expect(declinedSim?.passed).toBe(false);
    expect(declinedSim?.message).toContain('WrongSelector');
    expect(declinedSim?.message).toContain(remainingWei.toString());
    expect(declinedSim?.details).toMatchObject({
      challengeDecision: 'WrongSelector',
      challengeDecisionCode: 7,
      remainingWei: remainingWei.toString(),
    });
  });
});
