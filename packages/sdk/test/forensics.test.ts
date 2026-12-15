import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, getAddress, padHex } from 'viem';
import { encodeWillPayCall } from '../src/abi.js';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import { analyzeFeeAttribution } from '../src/forensics.js';
import { FlightCheckRpcClient, toRpcHex } from '../src/rpc.js';
import type { Address, Hex, PaymentContext } from '../src/types.js';

const SENDER: Address = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
const SPONSOR: Address = PHAROS_ATLANTIC.contracts.targetedSponsor;
const SPONSOR_VAULT: Address = PHAROS_ATLANTIC.contracts.sponsorVault;
const REFERENCE_APP: Address = PHAROS_ATLANTIC.contracts.defaultReferenceApp;

const SAMPLE_TX_HASH: Hex =
  '0x4e17d5bf1111111111111111111111111111111111111111111111111111359b';

function makeTargetedSponsorLog(
  sender: Address = SENDER,
  target: Address = REFERENCE_APP,
  feeOrFlag = 1n,
  gasLimit = 147_884n,
) {
  return {
    address: SPONSOR,
    topics: [
      PHAROS_ATLANTIC.targetedSponsorLogTopic0,
      padHex(sender, { size: 32 }),
      padHex(target, { size: 32 }),
    ] as Hex[],
    data: encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [feeOrFlag, gasLimit],
    ),
  };
}

interface MockForensicsRpcConfig {
  tx: Record<string, unknown> | null;
  receipt: Record<string, unknown> | null;
  balances?: Record<string, Record<string, bigint | Error>>;
}

function createMockRpc(config: MockForensicsRpcConfig): {
  rpc: FlightCheckRpcClient;
  calls: Array<{ method: string; params: unknown[] }>;
} {
  const calls: Array<{ method: string; params: unknown[] }> = [];

  const fetchFn: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      id: number;
      method: string;
      params: unknown[];
    };
    calls.push({ method: body.method, params: body.params });

    let result: unknown = null;
    let error: { code: number; message: string; data?: unknown } | undefined;

    if (body.method === 'eth_getTransactionByHash') {
      result = config.tx;
    } else if (body.method === 'eth_getTransactionReceipt') {
      result = config.receipt;
    } else if (body.method === 'eth_getBalance') {
      const addr = String(body.params[0]).toLowerCase();
      const tag = String(body.params[1]).toLowerCase();
      const entry = config.balances?.[addr]?.[tag] ?? config.balances?.['*']?.[tag];

      if (entry instanceof Error) {
        error = { code: -32000, message: entry.message };
      } else if (entry !== undefined) {
        result = toRpcHex(entry);
      } else {
        result = '0x0';
      }
    } else {
      throw new Error(`Unexpected RPC method in mock: ${body.method}`);
    }

    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        ...(error ? { error } : { result }),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const rpc = new FlightCheckRpcClient({
    rpcUrl: 'https://mock-atlantic.local',
    fetchFn,
    maxRetries: 0,
    baseDelayMs: 0,
    sleepFn: async () => {},
  });

  return { rpc, calls };
}

describe('Wei-Level Fee-Attribution Forensics X-Ray Engine', () => {
  it('classifies sponsored success from live snapshot (Atlantic tx 0x4e17d5bf...359b parity)', async () => {
    const gasUsed = 97_262n;
    const effectiveGasPrice = 1_000_000_000n;
    const totalFeeWei = gasUsed * effectiveGasPrice;
    const vaultBefore = 500_000_000_000_000_000n;
    const vaultAfter = vaultBefore - totalFeeWei;

    const { rpc } = createMockRpc({
      tx: {
        hash: SAMPLE_TX_HASH,
        type: '0x53',
        from: SENDER,
        to: REFERENCE_APP,
        value: '0x0',
        gasPrice: toRpcHex(effectiveGasPrice),
        input: '0xa0712d680000000000000000000000000000000000000000000000000000000000000005',
      },
      receipt: {
        transactionHash: SAMPLE_TX_HASH,
        type: '0x53',
        status: '0x1',
        blockNumber: toRpcHex(1_234_567n),
        transactionIndex: '0x2',
        from: SENDER,
        to: REFERENCE_APP,
        gasUsed: toRpcHex(gasUsed),
        effectiveGasPrice: toRpcHex(effectiveGasPrice),
        logs: [makeTargetedSponsorLog()],
      },
    });

    const report = await analyzeFeeAttribution(rpc, SAMPLE_TX_HASH, {
      snapshots: {
        senderBeforeWei: 1n,
        senderAfterWei: 1n,
        sponsorVaultBeforeWei: vaultBefore,
        sponsorVaultAfterWei: vaultAfter,
      },
    });

    expect(report.txHash).toBe(SAMPLE_TX_HASH);
    expect(report.explorerUrl).toBe(
      `https://atlantic.pharosscan.xyz/tx/${SAMPLE_TX_HASH}`,
    );
    expect(report.blockNumber).toBe(1_234_567n);
    expect(report.transactionIndex).toBe(2);
    expect(report.txType).toBe('0x53');
    expect(report.status).toBe('success');
    expect(report.gasUsed).toBe(gasUsed);
    expect(report.effectiveGasPrice).toBe(effectiveGasPrice);
    expect(report.totalFeeWei).toBe(97_262_000_000_000n);
    expect(report.senderDeltaWei).toBe(0n);
    expect(report.senderBalance.beforeWei).toBe(1n);
    expect(report.senderBalance.afterWei).toBe(1n);
    expect(report.senderBalance.deltaWei).toBe(0n);
    expect(report.sponsorDeltaMatchesFee).toBe(true);
    expect(report.quotaDrainedOnRevert).toBe(false);
    expect(report.feePayerClass).toBe('SPONSOR_PAID_SUCCESS');
    expect(report.evidenceSource).toBe('live-snapshot');
    expect(report.decodedLog).not.toBeNull();
    expect(getAddress(report.decodedLog!.sponsor)).toBe(getAddress(SPONSOR));
    expect(getAddress(report.sponsor!)).toBe(getAddress(SPONSOR));
    expect(getAddress(report.target!)).toBe(getAddress(REFERENCE_APP));
    expect(report.decodedWillPay).toBeNull();
    expect(report.narrative.toLowerCase()).toContain('sponsor');
    expect(report.narrative).toContain('97262000000000');
  });

  it('classifies sponsored app-level revert via archive state and sets quotaDrainedOnRevert=true', async () => {
    const revertHash: Hex =
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const blockNum = 2_000_000n;
    const gasUsed = 85_000n;
    const effectiveGasPrice = 1_000_000_000n;
    const totalFeeWei = gasUsed * effectiveGasPrice;
    const vaultBefore = 1_000_000_000_000_000_000n;
    const vaultAfter = vaultBefore - totalFeeWei;

    const { rpc, calls } = createMockRpc({
      tx: {
        hash: revertHash,
        type: '0x53',
        from: SENDER,
        to: REFERENCE_APP,
        value: '0x0',
        input: '0xa0712d680000000000000000000000000000000000000000000000000000000000000000',
      },
      receipt: {
        transactionHash: revertHash,
        type: '0x53',
        status: '0x0',
        blockNumber: toRpcHex(blockNum),
        transactionIndex: '0x0',
        from: SENDER,
        to: REFERENCE_APP,
        gasUsed: toRpcHex(gasUsed),
        effectiveGasPrice: toRpcHex(effectiveGasPrice),
        logs: [makeTargetedSponsorLog()],
      },
      balances: {
        [SENDER.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: 1n,
          [toRpcHex(blockNum)]: 1n,
        },
        [SPONSOR.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: 0n,
          [toRpcHex(blockNum)]: 0n,
        },
        [SPONSOR_VAULT.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: vaultBefore,
          [toRpcHex(blockNum)]: vaultAfter,
        },
      },
    });

    const report = await analyzeFeeAttribution(rpc, revertHash);

    expect(report.status).toBe('reverted');
    expect(report.evidenceSource).toBe('archive-state');
    expect(report.senderDeltaWei).toBe(0n);
    expect(report.sponsorDeltaMatchesFee).toBe(true);
    expect(report.quotaDrainedOnRevert).toBe(true);
    expect(report.feePayerClass).toBe('SPONSOR_PAID_REVERT_DRAIN');
    expect(report.narrative.toLowerCase()).toContain('revert');
    expect(report.narrative.toLowerCase()).toContain('drain');

    const balanceCalls = calls.filter((c) => c.method === 'eth_getBalance');
    expect(
      balanceCalls.some((c) => c.params[1] === toRpcHex(blockNum - 1n)),
    ).toBe(true);
    expect(balanceCalls.some((c) => c.params[1] === toRpcHex(blockNum))).toBe(
      true,
    );
  });

  it('decodes direct willPay calldata and classifies sender-paid transactions', async () => {
    const directHash: Hex =
      '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const ctx: PaymentContext = {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: SENDER,
      nonce: 7n,
      gasLimit: 150_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [
        {
          to: REFERENCE_APP,
          value: 0n,
          data: '0xa0712d680000000000000000000000000000000000000000000000000000000000000005',
        },
      ],
      payerData: '0x',
    };
    const willPayData = encodeWillPayCall(ctx);
    const gasUsed = 42_000n;
    const effectiveGasPrice = 1_000_000_000n;
    const totalFeeWei = gasUsed * effectiveGasPrice;
    const senderBefore = 10_000_000_000_000_000n;
    const senderAfter = senderBefore - totalFeeWei;

    const { rpc } = createMockRpc({
      tx: {
        hash: directHash,
        type: '0x2',
        from: SENDER,
        to: SPONSOR,
        value: '0x0',
        input: willPayData,
      },
      receipt: {
        transactionHash: directHash,
        type: '0x2',
        status: '0x1',
        blockNumber: toRpcHex(2_100_000n),
        transactionIndex: '0x1',
        from: SENDER,
        to: SPONSOR,
        gasUsed: toRpcHex(gasUsed),
        effectiveGasPrice: toRpcHex(effectiveGasPrice),
        logs: [],
      },
    });

    const report = await analyzeFeeAttribution(rpc, directHash, {
      snapshots: {
        senderBeforeWei: senderBefore,
        senderAfterWei: senderAfter,
      },
    });

    expect(report.feePayerClass).toBe('SENDER_PAID_DIRECT_OR_REJECTED');
    expect(report.senderDeltaWei).toBe(-totalFeeWei);
    expect(report.quotaDrainedOnRevert).toBe(false);
    expect(report.decodedLog).toBeNull();
    expect(report.decodedWillPay).not.toBeNull();
    expect(getAddress(report.decodedWillPay!.sender)).toBe(getAddress(SENDER));
    expect(getAddress(report.decodedWillPay!.calls[0].to)).toBe(
      getAddress(REFERENCE_APP),
    );
    expect(report.sponsor).toBeNull();
    expect(getAddress(report.target!)).toBe(getAddress(REFERENCE_APP));
    expect(report.narrative.toLowerCase()).toContain('sender');
  });

  it('falls back gracefully to receipt-logs-only without throwing or fabricating 0n deltas on non-archive RPC', async () => {
    const nonArchiveHash: Hex =
      '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
    const blockNum = 3_000_000n;
    const gasUsed = 97_262n;
    const effectiveGasPrice = 1_000_000_000n;

    const { rpc } = createMockRpc({
      tx: {
        hash: nonArchiveHash,
        type: '0x53',
        from: SENDER,
        to: REFERENCE_APP,
        value: '0x0',
        input: '0xa0712d680000000000000000000000000000000000000000000000000000000000000005',
      },
      receipt: {
        transactionHash: nonArchiveHash,
        type: '0x53',
        status: '0x1',
        blockNumber: toRpcHex(blockNum),
        transactionIndex: '0x0',
        from: SENDER,
        to: REFERENCE_APP,
        gasUsed: toRpcHex(gasUsed),
        effectiveGasPrice: toRpcHex(effectiveGasPrice),
        logs: [makeTargetedSponsorLog()],
      },
      balances: {
        '*': {
          [toRpcHex(blockNum - 1n)]: new Error(
            'missing trie node: historical state unavailable',
          ),
          [toRpcHex(blockNum)]: 1n,
        },
      },
    });

    const report = await analyzeFeeAttribution(rpc, nonArchiveHash);

    expect(report.evidenceSource).toBe('receipt-logs-only');
    expect(report.feePayerClass).toBe('INCONCLUSIVE_LOGS_ONLY');
    expect(report.senderBalance.beforeWei).toBeNull();
    expect(report.senderBalance.afterWei).toBeNull();
    expect(report.senderBalance.deltaWei).toBeNull();
    expect(report.senderDeltaWei).toBeNull();
    expect(report.sponsorBalance).toBeUndefined();
    expect(report.sponsorDeltaMatchesFee).toBeNull();
    expect(report.quotaDrainedOnRevert).toBe(false);
    expect(report.decodedLog).not.toBeNull();
    expect(report.totalFeeWei).toBe(gasUsed * effectiveGasPrice);
    expect(report.narrative.toLowerCase()).toContain('archive');
  });

  it('recognizes RPC payer/sponsor fields when TargetedSponsor log is absent', async () => {
    const rpcFieldHash: Hex =
      '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd';
    const blockNum = 3_100_000n;
    const gasUsed = 60_000n;
    const effectiveGasPrice = 1_000_000_000n;
    const totalFeeWei = gasUsed * effectiveGasPrice;

    const { rpc } = createMockRpc({
      tx: {
        hash: rpcFieldHash,
        type: '0x53',
        from: SENDER,
        to: REFERENCE_APP,
        payer: SPONSOR,
        value: '0x0',
        input: '0x',
      },
      receipt: {
        transactionHash: rpcFieldHash,
        type: '0x53',
        status: '0x1',
        blockNumber: toRpcHex(blockNum),
        transactionIndex: '0x0',
        from: SENDER,
        to: REFERENCE_APP,
        gasUsed: toRpcHex(gasUsed),
        effectiveGasPrice: toRpcHex(effectiveGasPrice),
        logs: [],
      },
      balances: {
        [SENDER.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: 500n,
          [toRpcHex(blockNum)]: 500n,
        },
        [SPONSOR.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: 1_000_000_000_000_000n,
          [toRpcHex(blockNum)]: 1_000_000_000_000_000n - totalFeeWei,
        },
      },
    });

    const report = await analyzeFeeAttribution(rpc, rpcFieldHash);

    expect(report.feePayerClass).toBe('SPONSOR_PAID_SUCCESS');
    expect(report.evidenceSource).toBe('archive-state');
    expect(getAddress(report.sponsor!)).toBe(getAddress(SPONSOR));
    expect(report.sponsorDeltaMatchesFee).toBe(true);
    expect(report.senderDeltaWei).toBe(0n);
  });

  it('handles pending and missing transactions cleanly', async () => {
    const pendingHash: Hex =
      '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    const missingHash: Hex =
      '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

    const { rpc: pendingRpc } = createMockRpc({
      tx: {
        hash: pendingHash,
        type: '0x53',
        from: SENDER,
        to: REFERENCE_APP,
        value: '0x0',
        maxFeePerGas: toRpcHex(1_000_000_000n),
        input: '0x',
      },
      receipt: null,
    });

    const pendingReport = await analyzeFeeAttribution(pendingRpc, pendingHash);
    expect(pendingReport.status).toBe('pending');
    expect(pendingReport.blockNumber).toBeNull();
    expect(pendingReport.transactionIndex).toBeNull();
    expect(pendingReport.feePayerClass).toBe('INCONCLUSIVE_LOGS_ONLY');
    expect(pendingReport.evidenceSource).toBe('receipt-logs-only');
    expect(pendingReport.senderDeltaWei).toBeNull();

    const { rpc: missingRpc } = createMockRpc({ tx: null, receipt: null });
    await expect(analyzeFeeAttribution(missingRpc, missingHash)).rejects.toThrow(
      /not found/i,
    );
  });

  it('decodes ChallengeSponsor QuotaReserved event and recognizes receipt.payer directly', async () => {
    const challengeHash: Hex =
      '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
    const challengeSponsor = PHAROS_ATLANTIC.contracts.challengeSponsor;
    const referenceApp = PHAROS_ATLANTIC.contracts.referenceApp;
    const blockNum = 4_200_000n;
    const gasUsed = 78_000n;
    const effectiveGasPrice = 1_000_000_000n;
    const totalFeeWei = gasUsed * effectiveGasPrice;
    const reservedWei = 150_000_000_000_000n;
    const remainingWei = 409_999_850_000_000_000_000n;

    const quotaReservedLog = {
      address: challengeSponsor,
      topics: [
        PHAROS_ATLANTIC.quotaReservedLogTopic0,
        padHex(SENDER, { size: 32 }),
        padHex('0x07', { size: 32 }),
      ] as Hex[],
      data: encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }],
        [reservedWei, remainingWei],
      ),
    };

    const { rpc } = createMockRpc({
      tx: {
        hash: challengeHash,
        type: '0x53',
        from: SENDER,
        to: referenceApp,
        value: '0x0',
        input: '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
      },
      receipt: {
        transactionHash: challengeHash,
        type: '0x53',
        status: '0x1',
        payer: challengeSponsor,
        blockNumber: toRpcHex(blockNum),
        transactionIndex: '0x0',
        from: SENDER,
        to: referenceApp,
        gasUsed: toRpcHex(gasUsed),
        effectiveGasPrice: toRpcHex(effectiveGasPrice),
        logs: [quotaReservedLog],
      },
      balances: {
        [SENDER.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: 10_000_000_000_000_000n,
          [toRpcHex(blockNum)]: 10_000_000_000_000_000n,
        },
        [SPONSOR_VAULT.toLowerCase()]: {
          [toRpcHex(blockNum - 1n)]: 410_000_000_000_000_000_000n,
          [toRpcHex(blockNum)]: 410_000_000_000_000_000_000n - totalFeeWei,
        },
      },
    });

    const report = await analyzeFeeAttribution(rpc, challengeHash);

    expect(report.feePayerClass).toBe('SPONSOR_PAID_SUCCESS');
    expect(getAddress(report.sponsor!)).toBe(getAddress(challengeSponsor));
    expect(report.sponsorDeltaMatchesFee).toBe(true);
    expect(report.senderDeltaWei).toBe(0n);
    expect(report.decodedLog).toBeNull();
    expect(report.decodedQuotaReserved).not.toBeNull();
    expect(report.decodedQuotaReserved!.nonce).toBe(7n);
    expect(report.decodedQuotaReserved!.reservedWei).toBe(reservedWei);
    expect(report.decodedQuotaReserved!.remainingWei).toBe(remainingWei);
    expect(report.narrative).toContain('QuotaReserved');
    expect(report.narrative).toContain(reservedWei.toString());
    expect(report.narrative).toContain(remainingWei.toString());
  });
});
