import {
  analyzeFeeAttribution,
  type AnalyzeFeeAttributionOptions,
} from './forensics.js';
import type { FlightCheckRpcClient } from './rpc.js';
import type {
  ConcurrencyRaceResult,
  FeeAttributionReport,
  Hex,
  RaceEntry,
} from './types.js';

export interface RaceReconstructionInput {
  label: string;
  report?: FeeAttributionReport;
  txHash?: Hex | null;
  status?: RaceEntry['status'];
  error?: string;
}

export interface ExecuteConcurrencyRaceParams {
  rpc: FlightCheckRpcClient;
  broadcastA: () => Promise<Hex>;
  broadcastB: () => Promise<Hex>;
  waitForReceipt: (hash: Hex) => Promise<void>;
  labelA?: string;
  labelB?: string;
  attributionOptions?: AnalyzeFeeAttributionOptions;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function toRaceEntry(input: RaceReconstructionInput): RaceEntry {
  if (input.report) {
    return {
      label: input.label,
      txHash: input.report.txHash,
      blockNumber: input.report.blockNumber,
      transactionIndex: input.report.transactionIndex,
      status: input.report.status,
      feePayerClass: input.report.feePayerClass,
      report: input.report,
      ...(input.error ? { error: input.error } : {}),
    };
  }

  return {
    label: input.label,
    txHash: input.txHash ?? null,
    blockNumber: null,
    transactionIndex: null,
    status: input.status ?? 'rejected',
    ...(input.error ? { error: input.error } : {}),
  };
}

function compareRaceEntries(
  a: { entry: RaceEntry; index: number },
  b: { entry: RaceEntry; index: number },
): number {
  const aBlock = a.entry.blockNumber;
  const bBlock = b.entry.blockNumber;

  if (aBlock === null && bBlock !== null) {
    return 1;
  }
  if (aBlock !== null && bBlock === null) {
    return -1;
  }
  if (aBlock !== null && bBlock !== null && aBlock !== bBlock) {
    return aBlock < bBlock ? -1 : 1;
  }

  const aTxIdx = a.entry.transactionIndex;
  const bTxIdx = b.entry.transactionIndex;

  if (aTxIdx === null && bTxIdx !== null) {
    return 1;
  }
  if (aTxIdx !== null && bTxIdx === null) {
    return -1;
  }
  if (aTxIdx !== null && bTxIdx !== null && aTxIdx !== bTxIdx) {
    return aTxIdx - bTxIdx;
  }

  return a.index - b.index;
}

function isApprovedSponsoredEntry(entry: RaceEntry): boolean {
  if (entry.status !== 'success') {
    return false;
  }
  if (entry.feePayerClass === 'SPONSOR_PAID_SUCCESS') {
    return true;
  }
  // When archive state is unavailable, forensics returns INCONCLUSIVE_LOGS_ONLY
  // even though the mined receipt shows a successful sponsored execution.
  if (
    entry.feePayerClass === 'INCONCLUSIVE_LOGS_ONLY' &&
    entry.report !== undefined &&
    (entry.report.decodedLog !== null ||
      entry.report.decodedQuotaReserved != null ||
      entry.report.sponsor !== null)
  ) {
    return true;
  }
  return false;
}

function describeEntry(entry: RaceEntry): string {
  if (entry.blockNumber !== null && entry.transactionIndex !== null) {
    return `${entry.label} (block=${entry.blockNumber}, txIndex=${entry.transactionIndex}, status=${entry.status}, class=${entry.feePayerClass ?? 'unknown'})`;
  }
  if (entry.status === 'pending') {
    return `${entry.label} (tx=${entry.txHash ?? 'none'}, pending)`;
  }
  const reason = entry.error ? `: ${entry.error}` : '';
  return `${entry.label} (rejected${reason})`;
}

function buildRaceExplanation(params: {
  entries: RaceEntry[];
  sameBlock: boolean;
  approvedEntries: RaceEntry[];
  invariantHolds: boolean;
}): string {
  const { entries, sameBlock, approvedEntries, invariantHolds } = params;

  if (entries.length === 0) {
    return 'No race entries to reconstruct; single-winner invariant holds (approvedCount=0 <= 1).';
  }

  const orderSummary = entries.map(describeEntry).join(' -> ');
  const approvedCount = approvedEntries.length;

  if (!invariantHolds) {
    const approvedLabels = approvedEntries.map((entry) => entry.label).join(', ');
    const locationClause = sameBlock
      ? `All transactions landed in the same block ${entries[0].blockNumber}.`
      : 'Transactions landed across distinct blocks or outcomes.';
    return `INVARIANT VIOLATION: ${approvedCount} sponsored transactions were approved (${approvedLabels}), violating the single-winner-per-quota invariant (approvedCount=${approvedCount} > 1). ${locationClause} Ordered sequence: ${orderSummary}.`;
  }

  if (approvedCount === 1) {
    const winner = approvedEntries[0];
    const losers = entries
      .filter((entry) => entry !== winner)
      .map(describeEntry)
      .join(', ');
    const loserClause = losers ? `, while ${losers} did not succeed` : '';

    if (sameBlock) {
      return `Single-winner invariant holds: all transactions landed in block ${winner.blockNumber}, ordered deterministically as ${orderSummary}. ${winner.label} won at transactionIndex ${winner.transactionIndex} (${winner.feePayerClass ?? 'approved'})${loserClause}.`;
    }

    const minedBlocks = Array.from(
      new Set(
        entries
          .map((entry) => entry.blockNumber)
          .filter((block): block is bigint => block !== null)
          .map((block) => block.toString()),
      ),
    );
    if (minedBlocks.length > 1) {
      return `Single-winner invariant holds across different blocks (${minedBlocks.join(', ')}): ${winner.label} was approved in block ${winner.blockNumber} at transactionIndex ${winner.transactionIndex}${loserClause}. Ordered sequence: ${orderSummary}.`;
    }

    return `Single-winner invariant holds (not same-block): ${winner.label} was approved in block ${winner.blockNumber} at transactionIndex ${winner.transactionIndex}${loserClause}. Ordered sequence: ${orderSummary}.`;
  }

  const allRejectedBeforeInclusion = entries.every(
    (entry) => entry.status === 'rejected' && entry.blockNumber === null,
  );
  if (allRejectedBeforeInclusion) {
    return `Dual rejection (0 approved): all ${entries.length} concurrent attempts were rejected before block inclusion (${orderSummary}). Single-winner invariant holds (approvedCount=0 <= 1).`;
  }

  const scopeClause = sameBlock
    ? `same block ${entries[0].blockNumber}`
    : 'different blocks or pre-inclusion rejections';
  return `No sponsored winner (0 approved across ${scopeClause}): ${orderSummary}. Single-winner invariant holds (approvedCount=0 <= 1).`;
}

/**
 * Deterministically reconstructs canonical block/txIndex ordering for concurrent
 * sponsored transaction attempts and checks the single-winner-per-quota invariant.
 */
export function reconstructRaceOrder(
  entries: ReadonlyArray<RaceReconstructionInput>,
): ConcurrencyRaceResult {
  const sorted = entries
    .map((input, index) => ({ entry: toRaceEntry(input), index }))
    .sort(compareRaceEntries)
    .map((item) => item.entry);

  const minedEntries = sorted.filter((entry) => entry.blockNumber !== null);
  const sameBlock =
    sorted.length >= 2 &&
    minedEntries.length === sorted.length &&
    new Set(minedEntries.map((entry) => entry.blockNumber!.toString())).size === 1;

  const approvedEntries = sorted.filter(isApprovedSponsoredEntry);
  const approvedCount = approvedEntries.length;
  const winnerLabel = approvedEntries[0]?.label ?? null;
  const invariantHolds = approvedCount <= 1;

  const explanation = buildRaceExplanation({
    entries: sorted,
    sameBlock,
    approvedEntries,
    invariantHolds,
  });

  return {
    entries: sorted,
    sameBlock,
    approvedCount,
    winnerLabel,
    invariantHolds,
    explanation,
  };
}

/**
 * Fires two concurrent sponsored transaction broadcasts simultaneously via
 * `Promise.allSettled`, awaits mined receipts for fulfilled hashes, runs
 * fee-attribution forensics, and returns canonical race ordering.
 */
export async function executeConcurrencyRace(
  params: ExecuteConcurrencyRaceParams,
): Promise<ConcurrencyRaceResult> {
  const {
    rpc,
    broadcastA,
    broadcastB,
    waitForReceipt,
    labelA = 'Account 1',
    labelB = 'Account 2',
    attributionOptions,
  } = params;

  const [settledA, settledB] = await Promise.allSettled([
    broadcastA(),
    broadcastB(),
  ]);

  const candidates = [
    { label: labelA, settled: settledA },
    { label: labelB, settled: settledB },
  ];

  const reconstructedInputs = await Promise.all(
    candidates.map(async ({ label, settled }): Promise<RaceReconstructionInput> => {
      if (settled.status === 'rejected') {
        return {
          label,
          txHash: null,
          status: 'rejected',
          error: formatError(settled.reason),
        };
      }

      const txHash = settled.value;
      try {
        await waitForReceipt(txHash);
        const report = await analyzeFeeAttribution(
          rpc,
          txHash,
          attributionOptions,
        );
        return { label, report };
      } catch (err) {
        return {
          label,
          txHash,
          status: 'rejected',
          error: formatError(err),
        };
      }
    }),
  );

  return reconstructRaceOrder(reconstructedInputs);
}
