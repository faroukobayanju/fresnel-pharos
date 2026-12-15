import { getAddress } from 'viem';
import {
  decodeQuotaReservedLog,
  decodeTargetedSponsorLog,
  decodeWillPayCall,
} from './abi.js';
import { PHAROS_ATLANTIC } from './constants.js';
import { type FlightCheckRpcClient, hexToBigInt } from './rpc.js';
import type {
  Address,
  BalanceDelta,
  EvidenceSource,
  FeeAttributionReport,
  FeePayerClass,
  Hex,
  PaymentContext,
  QuotaReservedLogEvent,
  TargetedSponsorLogEvent,
} from './types.js';

const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000';
const ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

export interface AttributionSnapshots {
  senderBeforeWei: bigint;
  senderAfterWei: bigint;
  sponsorVaultBeforeWei?: bigint;
  sponsorVaultAfterWei?: bigint;
}

export interface AnalyzeFeeAttributionOptions {
  snapshots?: AttributionSnapshots;
  knownSponsors?: Address[];
}

interface RawRpcLog {
  address?: unknown;
  topics?: unknown;
  data?: unknown;
}

function asHexString(value: unknown): string | undefined {
  return typeof value === 'string' && value.startsWith('0x') ? value : undefined;
}

function normalizeAddress(value: unknown): Address | null {
  if (typeof value !== 'string' || !ADDRESS_REGEX.test(value)) {
    return null;
  }
  return getAddress(value);
}

function normalizeNonZeroAddress(value: unknown): Address | null {
  const addr = normalizeAddress(value);
  if (!addr || addr === ZERO_ADDRESS) {
    return null;
  }
  return addr;
}

function parseReceiptStatus(receipt: Record<string, unknown> | null): 'success' | 'reverted' | 'pending' {
  if (!receipt) {
    return 'pending';
  }
  const raw = receipt.status;
  if (raw === '0x1' || raw === '1' || raw === 1 || raw === true) {
    return 'success';
  }
  if (raw === '0x0' || raw === '0' || raw === 0 || raw === false) {
    return 'reverted';
  }
  if (typeof raw === 'string' && raw.startsWith('0x')) {
    return hexToBigInt(raw) === 1n ? 'success' : 'reverted';
  }
  return 'reverted';
}

function makeDelta(address: Address, beforeWei: bigint, afterWei: bigint): BalanceDelta {
  return {
    address,
    beforeWei,
    afterWei,
    deltaWei: afterWei - beforeWei,
  };
}

function makeUnmeasuredDelta(address: Address): BalanceDelta {
  return {
    address,
    beforeWei: null,
    afterWei: null,
    deltaWei: null,
  };
}

function tryDecodeWillPay(inputHex: string | undefined): PaymentContext | null {
  if (
    !inputHex ||
    !inputHex.toLowerCase().startsWith(PHAROS_ATLANTIC.willPaySelector.toLowerCase())
  ) {
    return null;
  }
  try {
    return decodeWillPayCall(inputHex as Hex);
  } catch {
    return null;
  }
}

function findFirstTargetedSponsorLog(logs: unknown): TargetedSponsorLogEvent | null {
  if (!Array.isArray(logs)) {
    return null;
  }

  for (const item of logs) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as RawRpcLog;
    const address = normalizeAddress(candidate.address);
    const data = asHexString(candidate.data) as Hex | undefined;
    if (
      !address ||
      !data ||
      !Array.isArray(candidate.topics) ||
      !candidate.topics.every((topic) => typeof topic === 'string' && topic.startsWith('0x'))
    ) {
      continue;
    }

    const decoded = decodeTargetedSponsorLog({
      address,
      topics: candidate.topics as Hex[],
      data,
    });
    if (decoded) {
      return decoded;
    }
  }

  return null;
}

function findFirstQuotaReservedLog(logs: unknown): QuotaReservedLogEvent | null {
  if (!Array.isArray(logs)) {
    return null;
  }

  for (const item of logs) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as RawRpcLog;
    const address = normalizeAddress(candidate.address);
    const data = asHexString(candidate.data) as Hex | undefined;
    if (
      !address ||
      !data ||
      !Array.isArray(candidate.topics) ||
      !candidate.topics.every((topic) => typeof topic === 'string' && topic.startsWith('0x'))
    ) {
      continue;
    }

    const decoded = decodeQuotaReservedLog({
      address,
      topics: candidate.topics as Hex[],
      data,
    });
    if (decoded) {
      return decoded;
    }
  }

  return null;
}

function deduplicateAddresses(
  candidates: Array<Address | null | undefined>,
  exclude: Address,
): Address[] {
  const seen = new Set<string>([exclude.toLowerCase()]);
  const result: Address[] = [];
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const normalized = getAddress(candidate);
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

async function resolveBalances(params: {
  rpc: FlightCheckRpcClient;
  blockNumber: bigint | null;
  status: 'success' | 'reverted' | 'pending';
  senderAddress: Address;
  sponsor: Address | null;
  knownSponsors?: Address[];
  totalFeeWei: bigint;
  snapshots?: AttributionSnapshots;
}): Promise<{
  evidenceSource: EvidenceSource;
  senderBalance: BalanceDelta;
  sponsorBalance?: BalanceDelta;
  discoveredSponsor: Address | null;
}> {
  const {
    rpc,
    blockNumber,
    status,
    senderAddress,
    sponsor,
    knownSponsors,
    totalFeeWei,
    snapshots,
  } = params;

  if (snapshots) {
    const senderBalance = makeDelta(
      senderAddress,
      snapshots.senderBeforeWei,
      snapshots.senderAfterWei,
    );

    let sponsorBalance: BalanceDelta | undefined;
    if (
      snapshots.sponsorVaultBeforeWei !== undefined &&
      snapshots.sponsorVaultAfterWei !== undefined
    ) {
      const vaultBackedSponsor =
        !sponsor ||
        sponsor.toLowerCase() ===
          PHAROS_ATLANTIC.contracts.targetedSponsor.toLowerCase() ||
        sponsor.toLowerCase() ===
          PHAROS_ATLANTIC.contracts.challengeSponsor.toLowerCase();
      const vaultAddress = vaultBackedSponsor
        ? PHAROS_ATLANTIC.contracts.sponsorVault
        : sponsor;
      sponsorBalance = makeDelta(
        vaultAddress,
        snapshots.sponsorVaultBeforeWei,
        snapshots.sponsorVaultAfterWei,
      );
    }

    return {
      evidenceSource: 'live-snapshot',
      senderBalance,
      sponsorBalance,
      discoveredSponsor: null,
    };
  }

  if (status !== 'pending' && blockNumber !== null && blockNumber > 0n) {
    try {
      const [senderBeforeWei, senderAfterWei] = await Promise.all([
        rpc.getBalance(senderAddress, blockNumber - 1n),
        rpc.getBalance(senderAddress, blockNumber),
      ]);
      const senderBalance = makeDelta(senderAddress, senderBeforeWei, senderAfterWei);

      const sponsorCandidates = sponsor
        ? deduplicateAddresses(
            [
              sponsor,
              PHAROS_ATLANTIC.contracts.sponsorVault,
              ...(knownSponsors ?? []),
            ],
            senderAddress,
          )
        : deduplicateAddresses(knownSponsors ?? [], senderAddress);

      let sponsorBalance: BalanceDelta | undefined;
      let discoveredSponsor: Address | null = null;

      for (const candidate of sponsorCandidates) {
        try {
          const [beforeWei, afterWei] = await Promise.all([
            rpc.getBalance(candidate, blockNumber - 1n),
            rpc.getBalance(candidate, blockNumber),
          ]);
          const delta = makeDelta(candidate, beforeWei, afterWei);
          if (!sponsorBalance) {
            sponsorBalance = delta;
          }
          if (totalFeeWei > 0n && beforeWei - afterWei === totalFeeWei) {
            sponsorBalance = delta;
            if (!sponsor) {
              discoveredSponsor = candidate;
            }
            break;
          }
        } catch {
          // Continue checking remaining candidates if one historical lookup fails.
        }
      }

      return {
        evidenceSource: 'archive-state',
        senderBalance,
        sponsorBalance,
        discoveredSponsor,
      };
    } catch {
      // Non-archive RPC nodes reject blockNumber - 1 lookups; fall back cleanly.
    }
  }

  return {
    evidenceSource: 'receipt-logs-only',
    senderBalance: makeUnmeasuredDelta(senderAddress),
    sponsorBalance: undefined,
    discoveredSponsor: null,
  };
}

function classifyAttribution(params: {
  status: 'success' | 'reverted' | 'pending';
  evidenceSource: EvidenceSource;
  totalFeeWei: bigint;
  txValueWei: bigint;
  senderBalance: BalanceDelta;
  sponsorBalance?: BalanceDelta;
  decodedLog: TargetedSponsorLogEvent | null;
  decodedQuotaReserved: QuotaReservedLogEvent | null;
  rpcSponsor: Address | null;
}): {
  feePayerClass: FeePayerClass;
  quotaDrainedOnRevert: boolean;
  sponsorDeltaMatchesFee: boolean | null;
} {
  const {
    status,
    evidenceSource,
    totalFeeWei,
    txValueWei,
    senderBalance,
    sponsorBalance,
    decodedLog,
    decodedQuotaReserved,
    rpcSponsor,
  } = params;

  const sponsorDeltaMatchesFee =
    sponsorBalance?.deltaWei !== null && sponsorBalance?.deltaWei !== undefined
      ? -sponsorBalance.deltaWei === totalFeeWei
      : null;

  if (
    status === 'pending' ||
    evidenceSource === 'receipt-logs-only' ||
    senderBalance.deltaWei === null
  ) {
    return {
      feePayerClass: 'INCONCLUSIVE_LOGS_ONLY',
      quotaDrainedOnRevert: false,
      sponsorDeltaMatchesFee,
    };
  }

  const senderDeltaWei = senderBalance.deltaWei;
  const senderPaidWei = -senderDeltaWei;
  const hasSponsorSignal =
    decodedLog !== null ||
    decodedQuotaReserved !== null ||
    rpcSponsor !== null ||
    sponsorDeltaMatchesFee === true;

  const senderPaidExactFee =
    totalFeeWei > 0n &&
    (senderPaidWei === totalFeeWei || senderPaidWei === totalFeeWei + txValueWei);
  const senderPaidUnattributed =
    totalFeeWei > 0n && senderPaidWei >= totalFeeWei && !hasSponsorSignal;

  if (senderPaidExactFee || senderPaidUnattributed) {
    return {
      feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
      quotaDrainedOnRevert: false,
      sponsorDeltaMatchesFee,
    };
  }

  const senderSparedFee =
    senderDeltaWei === 0n ||
    (txValueWei > 0n &&
      senderDeltaWei === -txValueWei &&
      sponsorDeltaMatchesFee === true);

  if (hasSponsorSignal && totalFeeWei > 0n && senderSparedFee) {
    if (status === 'reverted') {
      return {
        feePayerClass: 'SPONSOR_PAID_REVERT_DRAIN',
        quotaDrainedOnRevert: true,
        sponsorDeltaMatchesFee,
      };
    }
    return {
      feePayerClass: 'SPONSOR_PAID_SUCCESS',
      quotaDrainedOnRevert: false,
      sponsorDeltaMatchesFee,
    };
  }

  return {
    feePayerClass: 'INCONCLUSIVE_LOGS_ONLY',
    quotaDrainedOnRevert: false,
    sponsorDeltaMatchesFee,
  };
}

function buildNarrative(report: Omit<FeeAttributionReport, 'narrative'>): string {
  const feeSummary = `${report.totalFeeWei} wei (${report.gasUsed} gas * ${report.effectiveGasPrice} wei/gas)`;
  const txLocation =
    report.blockNumber !== null
      ? `block ${report.blockNumber}`
      : 'pending mempool state';
  const logClause = report.decodedLog
    ? ` TargetedSponsor settlement log emitted by ${report.decodedLog.sponsor} for sender ${report.decodedLog.sender} -> target ${report.decodedLog.target} (feeOrFlag=${report.decodedLog.feeOrFlag}, gasLimit=${report.decodedLog.gasLimit}).`
    : '';
  const quotaClause = report.decodedQuotaReserved
    ? ` ChallengeSponsor QuotaReserved event emitted by ${report.decodedQuotaReserved.sponsor} for sender ${report.decodedQuotaReserved.sender} (nonce=${report.decodedQuotaReserved.nonce}, reservedWei=${report.decodedQuotaReserved.reservedWei}, remainingWei=${report.decodedQuotaReserved.remainingWei}).`
    : '';
  const willPayClause = report.decodedWillPay
    ? ` Decoded willPay(PaymentContext) calldata (0x1e0cf379) for inner sender ${report.decodedWillPay.sender}.`
    : '';

  switch (report.feePayerClass) {
    case 'SPONSOR_PAID_SUCCESS': {
      const vaultClause = report.sponsorBalance
        ? ` Sponsor pool ${report.sponsorBalance.address} delta=${report.sponsorBalance.deltaWei} wei (matches fee=${report.sponsorDeltaMatchesFee}).`
        : '';
      return `Sponsored Type ${report.txType} transaction succeeded in ${txLocation}; total fee ${feeSummary}. Sender ${report.senderBalance.address} balance delta was ${report.senderDeltaWei} wei, confirming the sponsor (${report.sponsor ?? 'unknown'}) covered all execution gas.${vaultClause}${logClause}${quotaClause}${willPayClause} Explorer: ${report.explorerUrl}`;
    }

    case 'SPONSOR_PAID_REVERT_DRAIN': {
      const vaultClause = report.sponsorBalance
        ? ` Sponsor pool ${report.sponsorBalance.address} delta=${report.sponsorBalance.deltaWei} wei (matches fee=${report.sponsorDeltaMatchesFee}).`
        : '';
      return `Sponsored Type ${report.txType} transaction REVERTED in ${txLocation}, yet still drained ${feeSummary} from the sponsor quota (${report.sponsor ?? 'unknown'}) while sender ${report.senderBalance.address} delta was ${report.senderDeltaWei} wei. Under Pharos 0x53 rules, application-level reverts still consume sponsor gas quota.${vaultClause}${logClause}${quotaClause}${willPayClause} Explorer: ${report.explorerUrl}`;
    }

    case 'SENDER_PAID_DIRECT_OR_REJECTED':
      return `Transaction (${report.txType}, status=${report.status}) in ${txLocation} charged total fee ${feeSummary} directly to sender ${report.senderBalance.address} (sender delta=${report.senderDeltaWei} wei, no sponsor settlement).${willPayClause}${logClause}${quotaClause} Explorer: ${report.explorerUrl}`;

    case 'INCONCLUSIVE_LOGS_ONLY':
    default: {
      if (report.status === 'pending') {
        return `Transaction ${report.txHash} (${report.txType}) is pending with no receipt yet; fee attribution is inconclusive without mined receipt and balance deltas.${willPayClause} Explorer: ${report.explorerUrl}`;
      }
      const archiveReason =
        report.evidenceSource === 'receipt-logs-only'
          ? 'Historical archive balance state at blockNumber - 1 was unavailable on this RPC node, so balance deltas are left null rather than fabricated.'
          : 'Measured balance deltas did not uniquely match a single fee payer.';
      return `Fee attribution for ${report.txType} transaction (status=${report.status}, total fee ${feeSummary}) in ${txLocation} is inconclusive (${report.evidenceSource}). ${archiveReason}${logClause}${quotaClause}${willPayClause} Explorer: ${report.explorerUrl}`;
    }
  }
}

/**
 * Performs wei-level fee attribution on a Pharos transaction using caller snapshots,
 * archive pre/post block balance lookups, or an honest receipt-logs-only fallback.
 */
export async function analyzeFeeAttribution(
  rpc: FlightCheckRpcClient,
  txHash: Hex,
  options?: AnalyzeFeeAttributionOptions,
): Promise<FeeAttributionReport> {
  const [tx, receipt] = await Promise.all([
    rpc.getTransactionByHash(txHash),
    rpc.getTransactionReceipt(txHash),
  ]);

  if (!tx && !receipt) {
    throw new Error(`Transaction ${txHash} was not found on RPC ${rpc.rpcUrl}.`);
  }

  const status = parseReceiptStatus(receipt);
  const blockNumber =
    receipt?.blockNumber != null ? hexToBigInt(String(receipt.blockNumber)) : null;
  const transactionIndex =
    receipt?.transactionIndex != null
      ? Number(hexToBigInt(String(receipt.transactionIndex)))
      : null;
  const txType =
    (typeof tx?.type === 'string' && tx.type) ||
    (typeof receipt?.type === 'string' && receipt.type) ||
    '0x0';

  const gasUsed = receipt ? hexToBigInt(asHexString(receipt.gasUsed)) : 0n;
  const effectiveGasPrice = hexToBigInt(
    asHexString(receipt?.effectiveGasPrice) ??
      asHexString(tx?.gasPrice) ??
      asHexString(tx?.maxFeePerGas),
  );
  const totalFeeWei = status === 'pending' ? 0n : gasUsed * effectiveGasPrice;
  const txValueWei = hexToBigInt(asHexString(tx?.value));

  const inputHex = asHexString(tx?.input) ?? asHexString(tx?.data);
  const decodedWillPay = tryDecodeWillPay(inputHex);
  const decodedLog = findFirstTargetedSponsorLog(receipt?.logs);
  const decodedQuotaReserved = findFirstQuotaReservedLog(receipt?.logs);

  const rpcSponsor =
    normalizeNonZeroAddress(receipt?.payer) ??
    normalizeNonZeroAddress(tx?.payer) ??
    normalizeNonZeroAddress(receipt?.sponsor) ??
    normalizeNonZeroAddress(tx?.sponsor);

  const from =
    normalizeAddress(tx?.from) ??
    normalizeAddress(receipt?.from) ??
    (decodedWillPay ? getAddress(decodedWillPay.sender) : null);
  const to = normalizeAddress(tx?.to) ?? normalizeAddress(receipt?.to);

  const initialSponsor =
    decodedLog?.sponsor ??
    decodedQuotaReserved?.sponsor ??
    rpcSponsor ??
    null;
  const target =
    decodedLog?.target ??
    (decodedWillPay?.calls[0]?.to ? getAddress(decodedWillPay.calls[0].to) : null) ??
    to;

  const senderAddress =
    from ?? decodedLog?.sender ?? decodedQuotaReserved?.sender ?? ZERO_ADDRESS;

  const balanceResolution = await resolveBalances({
    rpc,
    blockNumber,
    status,
    senderAddress,
    sponsor: initialSponsor,
    knownSponsors: options?.knownSponsors,
    totalFeeWei,
    snapshots: options?.snapshots,
  });

  const sponsor = initialSponsor ?? balanceResolution.discoveredSponsor;

  const classification = classifyAttribution({
    status,
    evidenceSource: balanceResolution.evidenceSource,
    totalFeeWei,
    txValueWei,
    senderBalance: balanceResolution.senderBalance,
    sponsorBalance: balanceResolution.sponsorBalance,
    decodedLog,
    decodedQuotaReserved,
    rpcSponsor,
  });

  const baseReport: Omit<FeeAttributionReport, 'narrative'> = {
    txHash,
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${txHash}`,
    blockNumber,
    transactionIndex,
    txType,
    status,
    from,
    to,
    sponsor,
    target,
    gasUsed,
    effectiveGasPrice,
    totalFeeWei,
    senderBalance: balanceResolution.senderBalance,
    ...(balanceResolution.sponsorBalance
      ? { sponsorBalance: balanceResolution.sponsorBalance }
      : {}),
    senderDeltaWei: balanceResolution.senderBalance.deltaWei,
    sponsorDeltaMatchesFee: classification.sponsorDeltaMatchesFee,
    quotaDrainedOnRevert: classification.quotaDrainedOnRevert,
    feePayerClass: classification.feePayerClass,
    evidenceSource: balanceResolution.evidenceSource,
    decodedLog,
    decodedQuotaReserved,
    decodedWillPay,
  };

  return {
    ...baseReport,
    narrative: buildNarrative(baseReport),
  };
}
