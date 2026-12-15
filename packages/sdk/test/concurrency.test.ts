import { describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters, padHex } from 'viem';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import {
  executeConcurrencyRace,
  reconstructRaceOrder,
} from '../src/concurrency.js';
import {
  Missing0x53EnvelopeError,
  create0x53Signer,
  decodeSponsoredTransaction,
  type SponsorTxEnvelopeInput,
} from '../src/signer0x53.js';
import { FlightCheckRpcClient, toRpcHex } from '../src/rpc.js';
import type {
  Address,
  FeeAttributionReport,
  FeePayerClass,
  Hex,
  PaymentContext,
} from '../src/types.js';

const ACCOUNT_1: Address = '0x1111111111111111111111111111111111111111';
const ACCOUNT_2: Address = '0x2222222222222222222222222222222222222222';
const SPONSOR: Address = PHAROS_ATLANTIC.contracts.targetedSponsor;
const SPONSOR_VAULT: Address = PHAROS_ATLANTIC.contracts.sponsorVault;
const REFERENCE_APP: Address = PHAROS_ATLANTIC.contracts.defaultReferenceApp;

const HASH_A: Hex =
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH_B: Hex =
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function makeReport(overrides: {
  txHash: Hex;
  blockNumber: bigint | null;
  transactionIndex: number | null;
  status: 'success' | 'reverted' | 'pending';
  feePayerClass: FeePayerClass;
  from?: Address;
}): FeeAttributionReport {
  const sender = overrides.from ?? ACCOUNT_1;
  const gasUsed = 97_000n;
  const effectiveGasPrice = 1_000_000_000n;
  const totalFeeWei =
    overrides.status === 'pending' ? 0n : gasUsed * effectiveGasPrice;

  return {
    txHash: overrides.txHash,
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${overrides.txHash}`,
    blockNumber: overrides.blockNumber,
    transactionIndex: overrides.transactionIndex,
    txType: '0x53',
    status: overrides.status,
    from: sender,
    to: REFERENCE_APP,
    sponsor:
      overrides.feePayerClass === 'SENDER_PAID_DIRECT_OR_REJECTED'
        ? null
        : SPONSOR,
    target: REFERENCE_APP,
    gasUsed,
    effectiveGasPrice,
    totalFeeWei,
    senderBalance: {
      address: sender,
      beforeWei: 1_000_000_000_000_000n,
      afterWei:
        overrides.feePayerClass === 'SENDER_PAID_DIRECT_OR_REJECTED'
          ? 1_000_000_000_000_000n - totalFeeWei
          : 1_000_000_000_000_000n,
      deltaWei:
        overrides.feePayerClass === 'SENDER_PAID_DIRECT_OR_REJECTED'
          ? -totalFeeWei
          : 0n,
    },
    senderDeltaWei:
      overrides.feePayerClass === 'SENDER_PAID_DIRECT_OR_REJECTED'
        ? -totalFeeWei
        : 0n,
    sponsorDeltaMatchesFee:
      overrides.feePayerClass === 'SPONSOR_PAID_SUCCESS' ||
      overrides.feePayerClass === 'SPONSOR_PAID_REVERT_DRAIN',
    quotaDrainedOnRevert:
      overrides.feePayerClass === 'SPONSOR_PAID_REVERT_DRAIN',
    feePayerClass: overrides.feePayerClass,
    evidenceSource: 'live-snapshot',
    decodedLog: null,
    decodedWillPay: null,
    narrative: 'mock narrative',
  };
}

function makeTargetedSponsorLog(sender: Address, target: Address = REFERENCE_APP) {
  return {
    address: SPONSOR,
    topics: [
      PHAROS_ATLANTIC.targetedSponsorLogTopic0,
      padHex(sender, { size: 32 }),
      padHex(target, { size: 32 }),
    ] as Hex[],
    data: encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [1n, 150_000n],
    ),
  };
}

function createRaceMockRpc(
  fixtures: Record<
    string,
    {
      tx: Record<string, unknown> | null;
      receipt: Record<string, unknown> | null;
      balances?: Record<string, Record<string, bigint>>;
    }
  >,
): FlightCheckRpcClient {
  const fetchFn: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      id: number;
      method: string;
      params: unknown[];
    };

    let result: unknown = null;
    if (
      body.method === 'eth_getTransactionByHash' ||
      body.method === 'eth_getTransactionReceipt'
    ) {
      const hash = String(body.params[0]).toLowerCase();
      const entry = fixtures[hash];
      result =
        body.method === 'eth_getTransactionByHash'
          ? entry?.tx ?? null
          : entry?.receipt ?? null;
    } else if (body.method === 'eth_getBalance') {
      const addr = String(body.params[0]).toLowerCase();
      const tag = String(body.params[1]).toLowerCase();
      let balance: bigint | undefined;
      for (const fixture of Object.values(fixtures)) {
        const candidate = fixture.balances?.[addr]?.[tag];
        if (candidate !== undefined) {
          balance = candidate;
          break;
        }
      }
      result = toRpcHex(balance ?? 0n);
    } else {
      throw new Error(`Unexpected RPC method in mock: ${body.method}`);
    }

    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  return new FlightCheckRpcClient({
    rpcUrl: 'https://mock-atlantic.local',
    fetchFn,
    maxRetries: 0,
    baseDelayMs: 0,
    sleepFn: async () => {},
  });
}

describe('Bonus C: Concurrency Race Engine', () => {
  it('orders same-block txs deterministically (Account 2 index 1 before Account 1 index 4) with invariantHolds=true', () => {
    const reportA = makeReport({
      txHash: HASH_A,
      blockNumber: 34_645_000n,
      transactionIndex: 4,
      status: 'reverted',
      feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
      from: ACCOUNT_1,
    });
    const reportB = makeReport({
      txHash: HASH_B,
      blockNumber: 34_645_000n,
      transactionIndex: 1,
      status: 'success',
      feePayerClass: 'SPONSOR_PAID_SUCCESS',
      from: ACCOUNT_2,
    });

    const result = reconstructRaceOrder([
      { label: 'Account 1', report: reportA },
      { label: 'Account 2', report: reportB },
    ]);

    expect(result.entries.map((entry) => entry.label)).toEqual([
      'Account 2',
      'Account 1',
    ]);
    expect(result.entries[0].transactionIndex).toBe(1);
    expect(result.entries[1].transactionIndex).toBe(4);
    expect(result.sameBlock).toBe(true);
    expect(result.approvedCount).toBe(1);
    expect(result.winnerLabel).toBe('Account 2');
    expect(result.invariantHolds).toBe(true);
    expect(result.explanation).toContain('34645000');
    expect(result.explanation).toContain('Account 2');
  });

  it('flags invariant violation loudly when both concurrent txs are sponsor-approved', () => {
    const reportA = makeReport({
      txHash: HASH_A,
      blockNumber: 34_645_000n,
      transactionIndex: 2,
      status: 'success',
      feePayerClass: 'SPONSOR_PAID_SUCCESS',
      from: ACCOUNT_1,
    });
    const reportB = makeReport({
      txHash: HASH_B,
      blockNumber: 34_645_000n,
      transactionIndex: 5,
      status: 'success',
      feePayerClass: 'SPONSOR_PAID_SUCCESS',
      from: ACCOUNT_2,
    });

    const result = reconstructRaceOrder([
      { label: 'Account 2', report: reportB },
      { label: 'Account 1', report: reportA },
    ]);

    expect(result.entries.map((entry) => entry.label)).toEqual([
      'Account 1',
      'Account 2',
    ]);
    expect(result.sameBlock).toBe(true);
    expect(result.approvedCount).toBe(2);
    expect(result.invariantHolds).toBe(false);
    expect(result.explanation).toMatch(/INVARIANT VIOLATION/i);
    expect(result.explanation).toContain('approvedCount=2');
  });

  it('handles different-block landings deterministically with sameBlock=false', () => {
    const reportA = makeReport({
      txHash: HASH_A,
      blockNumber: 34_645_002n,
      transactionIndex: 0,
      status: 'reverted',
      feePayerClass: 'SPONSOR_PAID_REVERT_DRAIN',
      from: ACCOUNT_1,
    });
    const reportB = makeReport({
      txHash: HASH_B,
      blockNumber: 34_645_001n,
      transactionIndex: 3,
      status: 'success',
      feePayerClass: 'SPONSOR_PAID_SUCCESS',
      from: ACCOUNT_2,
    });

    const result = reconstructRaceOrder([
      { label: 'Account 1', report: reportA },
      { label: 'Account 2', report: reportB },
    ]);

    expect(result.entries.map((entry) => entry.label)).toEqual([
      'Account 2',
      'Account 1',
    ]);
    expect(result.sameBlock).toBe(false);
    expect(result.approvedCount).toBe(1);
    expect(result.winnerLabel).toBe('Account 2');
    expect(result.invariantHolds).toBe(true);
    expect(result.explanation).toMatch(/different blocks/i);
    expect(result.explanation).toContain('34645001');
    expect(result.explanation).toContain('34645002');
  });

  it('handles dual rejection / zero winners and sorts null/pending entries to the end', () => {
    const pendingReport = makeReport({
      txHash: HASH_A,
      blockNumber: null,
      transactionIndex: null,
      status: 'pending',
      feePayerClass: 'INCONCLUSIVE_LOGS_ONLY',
      from: ACCOUNT_1,
    });
    const revertedReport = makeReport({
      txHash: HASH_B,
      blockNumber: 34_645_010n,
      transactionIndex: 1,
      status: 'reverted',
      feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
      from: ACCOUNT_2,
    });

    const mixedResult = reconstructRaceOrder([
      { label: 'Account 1', report: pendingReport },
      { label: 'Account 2', report: revertedReport },
    ]);

    expect(mixedResult.entries.map((entry) => entry.label)).toEqual([
      'Account 2',
      'Account 1',
    ]);
    expect(mixedResult.sameBlock).toBe(false);
    expect(mixedResult.approvedCount).toBe(0);
    expect(mixedResult.winnerLabel).toBeNull();
    expect(mixedResult.invariantHolds).toBe(true);
    expect(mixedResult.explanation).toMatch(/0 approved/i);

    const dualReverted = reconstructRaceOrder([
      {
        label: 'Account 1',
        report: makeReport({
          txHash: HASH_A,
          blockNumber: 34_645_010n,
          transactionIndex: 2,
          status: 'reverted',
          feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
          from: ACCOUNT_1,
        }),
      },
      {
        label: 'Account 2',
        report: revertedReport,
      },
    ]);

    expect(dualReverted.entries.map((entry) => entry.label)).toEqual([
      'Account 2',
      'Account 1',
    ]);
    expect(dualReverted.sameBlock).toBe(true);
    expect(dualReverted.approvedCount).toBe(0);
    expect(dualReverted.winnerLabel).toBeNull();
    expect(dualReverted.invariantHolds).toBe(true);
  });

  it('executeConcurrencyRace broadcasts simultaneously, awaits receipts, and reconstructs race order', async () => {
    const gasUsed = 97_000n;
    const gasPrice = 1_000_000_000n;
    const feeWei = gasUsed * gasPrice;
    const blockHex = toRpcHex(34_645_000n);
    const prevBlockHex = toRpcHex(34_644_999n);

    const rpc = createRaceMockRpc({
      [HASH_A.toLowerCase()]: {
        tx: {
          hash: HASH_A,
          type: '0x53',
          from: ACCOUNT_1,
          to: REFERENCE_APP,
          value: '0x0',
          gasPrice: toRpcHex(gasPrice),
        },
        receipt: {
          transactionHash: HASH_A,
          type: '0x53',
          status: '0x0',
          blockNumber: blockHex,
          transactionIndex: '0x4',
          from: ACCOUNT_1,
          to: REFERENCE_APP,
          gasUsed: toRpcHex(gasUsed),
          effectiveGasPrice: toRpcHex(gasPrice),
          logs: [],
        },
        balances: {
          [ACCOUNT_1.toLowerCase()]: {
            [prevBlockHex.toLowerCase()]: 1_000_000_000_000_000n,
            [blockHex.toLowerCase()]: 1_000_000_000_000_000n - feeWei,
          },
        },
      },
      [HASH_B.toLowerCase()]: {
        tx: {
          hash: HASH_B,
          type: '0x53',
          from: ACCOUNT_2,
          to: REFERENCE_APP,
          value: '0x0',
          gasPrice: toRpcHex(gasPrice),
        },
        receipt: {
          transactionHash: HASH_B,
          type: '0x53',
          status: '0x1',
          blockNumber: blockHex,
          transactionIndex: '0x1',
          from: ACCOUNT_2,
          to: REFERENCE_APP,
          gasUsed: toRpcHex(gasUsed),
          effectiveGasPrice: toRpcHex(gasPrice),
          logs: [makeTargetedSponsorLog(ACCOUNT_2)],
        },
        balances: {
          [ACCOUNT_2.toLowerCase()]: {
            [prevBlockHex.toLowerCase()]: 1_000_000_000_000_000n,
            [blockHex.toLowerCase()]: 1_000_000_000_000_000n,
          },
          [SPONSOR_VAULT.toLowerCase()]: {
            [prevBlockHex.toLowerCase()]: 500_000_000_000_000_000n,
            [blockHex.toLowerCase()]: 500_000_000_000_000_000n - feeWei,
          },
        },
      },
    });

    const events: string[] = [];
    let releaseBroadcasts!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseBroadcasts = resolve;
    });

    const broadcastA = vi.fn(async () => {
      events.push('start-A');
      await gate;
      return HASH_A;
    });
    const broadcastB = vi.fn(async () => {
      events.push('start-B');
      await gate;
      return HASH_B;
    });
    const waitForReceipt = vi.fn(async (hash: Hex) => {
      events.push(`wait-${hash}`);
    });

    const racePromise = executeConcurrencyRace({
      rpc,
      broadcastA,
      broadcastB,
      waitForReceipt,
    });

    // Both broadcasts must have started before the shared gate resolves.
    await Promise.resolve();
    expect(events).toEqual(['start-A', 'start-B']);
    releaseBroadcasts();

    const result = await racePromise;

    expect(waitForReceipt).toHaveBeenCalledTimes(2);
    expect(result.entries.map((entry) => entry.label)).toEqual([
      'Account 2',
      'Account 1',
    ]);
    expect(result.sameBlock).toBe(true);
    expect(result.approvedCount).toBe(1);
    expect(result.winnerLabel).toBe('Account 2');
    expect(result.invariantHolds).toBe(true);
  });

  it('executeConcurrencyRace preserves sibling result when one broadcast rejects', async () => {
    const gasUsed = 97_000n;
    const gasPrice = 1_000_000_000n;
    const feeWei = gasUsed * gasPrice;
    const blockHex = toRpcHex(34_645_000n);
    const prevBlockHex = toRpcHex(34_644_999n);

    const rpc = createRaceMockRpc({
      [HASH_B.toLowerCase()]: {
        tx: {
          hash: HASH_B,
          type: '0x53',
          from: ACCOUNT_2,
          to: REFERENCE_APP,
          value: '0x0',
          gasPrice: toRpcHex(gasPrice),
        },
        receipt: {
          transactionHash: HASH_B,
          type: '0x53',
          status: '0x1',
          blockNumber: blockHex,
          transactionIndex: '0x1',
          from: ACCOUNT_2,
          to: REFERENCE_APP,
          gasUsed: toRpcHex(gasUsed),
          effectiveGasPrice: toRpcHex(gasPrice),
          logs: [makeTargetedSponsorLog(ACCOUNT_2)],
        },
        balances: {
          [ACCOUNT_2.toLowerCase()]: {
            [prevBlockHex.toLowerCase()]: 1_000_000_000_000_000n,
            [blockHex.toLowerCase()]: 1_000_000_000_000_000n,
          },
          [SPONSOR_VAULT.toLowerCase()]: {
            [prevBlockHex.toLowerCase()]: 500_000_000_000_000_000n,
            [blockHex.toLowerCase()]: 500_000_000_000_000_000n - feeWei,
          },
        },
      },
    });

    const waitForReceipt = vi.fn(async () => {});

    const result = await executeConcurrencyRace({
      rpc,
      broadcastA: async () => {
        throw new Error('nonce too low / sponsor quota exhausted');
      },
      broadcastB: async () => HASH_B,
      waitForReceipt,
    });

    expect(waitForReceipt).toHaveBeenCalledTimes(1);
    expect(waitForReceipt).toHaveBeenCalledWith(HASH_B);
    expect(result.entries[0].label).toBe('Account 2');
    expect(result.entries[0].status).toBe('success');
    expect(result.entries[1].label).toBe('Account 1');
    expect(result.entries[1].status).toBe('rejected');
    expect(result.entries[1].txHash).toBeNull();
    expect(result.entries[1].error).toContain('sponsor quota exhausted');
    expect(result.sameBlock).toBe(false);
    expect(result.approvedCount).toBe(1);
    expect(result.winnerLabel).toBe('Account 2');
    expect(result.invariantHolds).toBe(true);
  });

  it('executeConcurrencyRace handles dual broadcast rejection cleanly', async () => {
    const rpc = createRaceMockRpc({});
    const waitForReceipt = vi.fn(async () => {});

    const result = await executeConcurrencyRace({
      rpc,
      broadcastA: async () => {
        throw new Error('rejected A');
      },
      broadcastB: async () => {
        throw new Error('rejected B');
      },
      waitForReceipt,
    });

    expect(waitForReceipt).not.toHaveBeenCalled();
    expect(result.sameBlock).toBe(false);
    expect(result.approvedCount).toBe(0);
    expect(result.winnerLabel).toBeNull();
    expect(result.invariantHolds).toBe(true);
    expect(result.entries.every((e) => e.status === 'rejected')).toBe(true);
    expect(result.explanation).toMatch(/dual rejection/i);
  });
});

describe('Pluggable 0x53 Signer Adapter', () => {
  const sampleCtx: PaymentContext = {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    sender: ACCOUNT_1,
    nonce: 0n,
    gasLimit: 150_000n,
    maxFeePerGas: 1_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    calls: [{ to: REFERENCE_APP, value: 0n, data: '0x1234' }],
    payerData: '0x',
  };

  const secretKey: Hex =
    '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';

  const envelopeInput: SponsorTxEnvelopeInput = {
    ctx: sampleCtx,
    sponsor: SPONSOR,
    privateKey: secretKey,
  };

  it('delegates cleanly when customSerializer is supplied', async () => {
    const expectedSigned: Hex = '0x53f86b01';
    const customSerializer = vi.fn(async (input: SponsorTxEnvelopeInput) => {
      expect(input.ctx).toEqual(sampleCtx);
      expect(input.sponsor).toBe(SPONSOR);
      return expectedSigned;
    });

    const signer = create0x53Signer({ customSerializer });
    expect(signer.mode).toBe('custom-rpc');

    const rawTx = await signer.signSponsoredTx(envelopeInput);
    expect(rawTx).toBe(expectedSigned);
    expect(customSerializer).toHaveBeenCalledTimes(1);
    expect(customSerializer).toHaveBeenCalledWith(envelopeInput);
  });

  it('defaults to native-0x53-rlp signing and throws Missing0x53EnvelopeError when requireCustomSerializer is set without leaking privateKey', async () => {
    const signer = create0x53Signer();
    expect(signer.mode).toBe('native-0x53-rlp');

    const raw = await signer.signSponsoredTx(envelopeInput);
    expect(raw.startsWith('0x53')).toBe(true);
    const decoded = await decodeSponsoredTransaction(raw);
    expect(decoded.payer).toBe(SPONSOR);
    expect(decoded.data).toBe('0x1234');

    const strictSigner = create0x53Signer({ requireCustomSerializer: true });
    expect(strictSigner.mode).toBe('quickstart-rlp');

    let caught: unknown;
    try {
      await strictSigner.signSponsoredTx(envelopeInput);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Missing0x53EnvelopeError);
    expect(caught).toBeInstanceOf(Error);
    const error = caught as Missing0x53EnvelopeError;
    expect(error.name).toBe('Missing0x53EnvelopeError');
    expect(error.message).toContain('0x53');
    expect(error.message).toContain('customSerializer');
    expect(error.message).toContain('signer0x53.ts');
    expect(error.message).not.toContain(secretKey);
    expect(error.message).not.toContain('deadbeef');
  });
});
