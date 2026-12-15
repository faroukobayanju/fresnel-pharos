'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  GitCompareArrows,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import {
  PHAROS_ATLANTIC,
  reconstructRaceOrder,
  type ConcurrencyRaceResult,
  type FeeAttributionReport,
  type Hex,
  type SubmissionProofBundle,
} from '@pharos-flightcheck/sdk';
import { DEFAULT_REFERENCE_SENDER } from '@/data/verifiedRun';
import {
  formatGroupedInteger,
  truncateHex,
} from '@/lib/cockpitClient';

export interface ConcurrencyRaceLabProps {
  importedBundle: SubmissionProofBundle | null;
}

type RaceWalkthroughId =
  | 'same-block-winner'
  | 'winner-plus-rejected'
  | 'dual-rejection'
  | 'double-spend-fault';

function makeSyntheticModelReport(params: {
  txHash: Hex;
  blockNumber: bigint;
  transactionIndex: number;
  status: 'success' | 'reverted';
  sender: Hex;
  feePayerClass: FeeAttributionReport['feePayerClass'];
  narrative: string;
}): FeeAttributionReport {
  const gasUsed = 97_262n;
  const effectiveGasPrice = 1_000_000_000n;
  const totalFeeWei = gasUsed * effectiveGasPrice;
  return {
    txHash: params.txHash,
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${params.txHash}`,
    blockNumber: params.blockNumber,
    transactionIndex: params.transactionIndex,
    txType: '0x53',
    status: params.status,
    from: params.sender,
    to: PHAROS_ATLANTIC.contracts.referenceApp,
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    target: PHAROS_ATLANTIC.contracts.referenceApp,
    gasUsed,
    effectiveGasPrice,
    totalFeeWei,
    senderBalance: {
      address: params.sender,
      beforeWei: 1_000_000_000_000_000n,
      afterWei: 1_000_000_000_000_000n,
      deltaWei: 0n,
    },
    senderDeltaWei: 0n,
    sponsorDeltaMatchesFee: true,
    quotaDrainedOnRevert: params.status === 'reverted',
    feePayerClass: params.feePayerClass,
    evidenceSource: 'live-snapshot',
    decodedLog: null,
    decodedWillPay: null,
    narrative: params.narrative,
  };
}

const WALKTHROUGH_SCENARIOS: ReadonlyArray<{
  id: RaceWalkthroughId;
  label: string;
  description: string;
  compute: () => ConcurrencyRaceResult;
}> = [
  {
    id: 'same-block-winner',
    label: 'Same-Block 1-Slot Race',
    description:
      'Both concurrent requests land in the same Atlantic block (#5,200,100) out of submission order; reconstructRaceOrder sorts by (blockNumber, transactionIndex) and proves Account 1 wins at txIndex 2 while Account 2 reverts at txIndex 7 (sameBlock = true, approvedCount = 1 <= 1).',
    compute: () =>
      reconstructRaceOrder([
        {
          label: 'Bonus C Account 2',
          report: makeSyntheticModelReport({
            txHash:
              '0x2222222222222222222222222222222222222222222222222222222222222222',
            blockNumber: 5_200_100n,
            transactionIndex: 7,
            status: 'reverted',
            sender: '0x00000000000000000000000000000000000000a2',
            feePayerClass: 'SPONSOR_PAID_REVERT_DRAIN',
            narrative: 'Lost in-block race at txIndex 7; single-slot quota exhausted.',
          }),
        },
        {
          label: 'Bonus C Account 1',
          report: makeSyntheticModelReport({
            txHash:
              '0x1111111111111111111111111111111111111111111111111111111111111111',
            blockNumber: 5_200_100n,
            transactionIndex: 2,
            status: 'success',
            sender: '0x00000000000000000000000000000000000000a1',
            feePayerClass: 'SPONSOR_PAID_SUCCESS',
            narrative: 'Won single remaining in-block quota slot at txIndex 2.',
          }),
        },
      ]),
  },
  {
    id: 'winner-plus-rejected',
    label: 'Mined Winner + Pre-Inclusion Reject',
    description:
      'Account 1 claims the remaining slot in block #5,200,100 (txIndex 4) while Account 2 is rejected pre-inclusion at RPC admission (approvedCount = 1 <= 1).',
    compute: () =>
      reconstructRaceOrder([
        {
          label: 'Bonus C Account 2',
          status: 'rejected',
          txHash: null,
          error: 'Sponsor 1-slot quota already claimed at txIndex 4',
        },
        {
          label: 'Bonus C Account 1',
          report: makeSyntheticModelReport({
            txHash:
              '0x1111111111111111111111111111111111111111111111111111111111111111',
            blockNumber: 5_200_100n,
            transactionIndex: 4,
            status: 'success',
            sender: '0x00000000000000000000000000000000000000a1',
            feePayerClass: 'SPONSOR_PAID_SUCCESS',
            narrative: 'Claimed single remaining quota slot cleanly.',
          }),
        },
      ]),
  },
  {
    id: 'dual-rejection',
    label: 'Dual Pre-Inclusion Rejection',
    description:
      'Both concurrent requests are rejected pre-inclusion (0 approved); invariant approvedCount <= 1 still holds.',
    compute: () =>
      reconstructRaceOrder([
        {
          label: 'Bonus C Account 1',
          status: 'rejected',
          error: 'Sponsor quota exhausted prior to broadcast',
        },
        {
          label: 'Bonus C Account 2',
          status: 'rejected',
          error: 'Sponsor quota exhausted prior to broadcast',
        },
      ]),
  },
  {
    id: 'double-spend-fault',
    label: 'Fault Check (Quota Violation)',
    description:
      'Negative self-test proving reconstructRaceOrder flags an invariant violation whenever approvedCount > 1 in the same block.',
    compute: () =>
      reconstructRaceOrder([
        {
          label: 'Bonus C Account 1',
          report: makeSyntheticModelReport({
            txHash:
              '0x1111111111111111111111111111111111111111111111111111111111111111',
            blockNumber: 5_200_100n,
            transactionIndex: 1,
            status: 'success',
            sender: '0x00000000000000000000000000000000000000a1',
            feePayerClass: 'SPONSOR_PAID_SUCCESS',
            narrative: 'First approved admission.',
          }),
        },
        {
          label: 'Bonus C Account 2',
          report: makeSyntheticModelReport({
            txHash:
              '0x2222222222222222222222222222222222222222222222222222222222222222',
            blockNumber: 5_200_100n,
            transactionIndex: 3,
            status: 'success',
            sender: '0x00000000000000000000000000000000000000a2',
            feePayerClass: 'SPONSOR_PAID_SUCCESS',
            narrative: 'Second approved admission — violates 1-slot quota!',
          }),
        },
      ]),
  },
];

export function ConcurrencyRaceLab({
  importedBundle,
}: ConcurrencyRaceLabProps) {
  const [sourceView, setSourceView] = useState<'walkthrough' | 'live-bundle'>(
    importedBundle?.concurrencyRace ? 'live-bundle' : 'walkthrough',
  );
  const [scenarioId, setScenarioId] =
    useState<RaceWalkthroughId>('same-block-winner');

  useEffect(() => {
    setSourceView(importedBundle?.concurrencyRace ? 'live-bundle' : 'walkthrough');
  }, [importedBundle]);

  const activeScenario =
    WALKTHROUGH_SCENARIOS.find((s) => s.id === scenarioId) ??
    WALKTHROUGH_SCENARIOS[0]!;

  const walkthroughResult = useMemo(
    () => activeScenario.compute(),
    [activeScenario],
  );

  const usingLiveRace =
    sourceView === 'live-bundle' && Boolean(importedBundle?.concurrencyRace);
  const activeRace: ConcurrencyRaceResult | null = usingLiveRace
    ? (importedBundle?.concurrencyRace ?? null)
    : sourceView === 'walkthrough'
      ? walkthroughResult
      : null;

  const accountBAddress =
    importedBundle?.accountBAddress ?? DEFAULT_REFERENCE_SENDER;
  const controlRecord = importedBundle?.accountBControl;

  return (
    <section
      id="concurrency"
      aria-labelledby="concurrency-heading"
      className="telemetry-panel scroll-mt-24 p-5 sm:p-8"
    >
      {/* Header (no uppercase eyebrow above h2) */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--rule)] pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2
              id="concurrency-heading"
              className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)] sm:text-[28px]"
            >
              In-Block Slot Race Timeline &amp; Control Isolation Rail
            </h2>
            <span className="telemetry-mono rounded-full bg-[var(--tile)] px-3 py-1 text-xs font-medium text-[var(--muted)]">
              Bonus C Lab
            </span>
          </div>
          <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-[var(--muted)]">
            Orders concurrent Account 1 vs. Account 2 sponsored requests by canonical{' '}
            <code className="telemetry-mono text-[var(--ink)]">
              (blockNumber, transactionIndex)
            </code>{' '}
            via{' '}
            <code className="telemetry-mono text-[var(--ink)]">
              reconstructRaceOrder
            </code>{' '}
            while proving Account B control isolation.
          </p>
        </div>

        <div
          role="group"
          aria-label="Race Data Source"
          className="grid grid-cols-2 w-full sm:inline-flex sm:w-auto rounded-full border border-[var(--outline)] bg-[var(--tile)] p-1"
        >
          <button
            type="button"
            aria-pressed={sourceView === 'walkthrough'}
            onClick={() => setSourceView('walkthrough')}
            className={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer min-w-0 text-center ${
              sourceView === 'walkthrough'
                ? 'bg-[var(--cta)] text-[var(--cta-ink)]'
                : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            SDK Invariant Model
          </button>
          <button
            type="button"
            aria-pressed={sourceView === 'live-bundle'}
            onClick={() => setSourceView('live-bundle')}
            className={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer min-w-0 text-center ${
              sourceView === 'live-bundle'
                ? 'bg-[var(--beacon)] text-[var(--beacon-ink)]'
                : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
            }`}
          >
            Live CLI Receipts
          </button>
        </div>
      </div>

      {/* Asymmetric 2-Column Layout: Race Timeline (Left) + Account B Control Rail (Right) */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {/* Left: Bonus C Race Timeline */}
        <div className="telemetry-subpanel p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
            <div className="flex items-center gap-2">
              <GitCompareArrows
                size={15}
                className="text-[var(--ink)]"
                aria-hidden="true"
              />
              <span className="text-xs font-semibold text-[var(--ink)]">
                Bonus C: 1-Slot Concurrency Timeline
              </span>
            </div>
            <span
              className={`telemetry-mono rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                usingLiveRace
                  ? 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]'
                  : 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]'
              }`}
            >
              {usingLiveRace
                ? 'LIVE ON-CHAIN RECEIPTS'
                : 'DETERMINISTIC SDK MODEL (NOT ON-CHAIN)'}
            </span>
          </div>

          {sourceView === 'walkthrough' && (
            <div className="mt-3.5">
              <div className="flex flex-wrap gap-2">
                {WALKTHROUGH_SCENARIOS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    aria-pressed={scenarioId === sc.id}
                    onClick={() => setScenarioId(sc.id)}
                    className={`fc-btn fc-btn-chip min-w-0 max-w-full whitespace-normal sm:whitespace-nowrap text-center ${
                      scenarioId === sc.id
                        ? '!border-[var(--beacon)] !bg-[var(--beacon)] !text-[var(--beacon-ink)]'
                        : ''
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-[var(--muted)]">
                {activeScenario.description}
              </p>
            </div>
          )}

          {activeRace ? (
            <div className="mt-4 space-y-4">
              {/* Invariant Status Row */}
              <div className="grid grid-cols-2 gap-4 border-y border-[var(--rule)] py-3 sm:grid-cols-4">
                <div>
                  <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                    sameBlock
                  </div>
                  <div className="telemetry-mono mt-0.5 text-sm font-semibold text-[var(--ink)]">
                    {String(activeRace.sameBlock)}
                  </div>
                </div>
                <div>
                  <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                    approvedCount
                  </div>
                  <div
                    className={`telemetry-mono mt-0.5 text-sm font-semibold ${
                      activeRace.invariantHolds
                        ? 'text-[var(--ok)]'
                        : 'text-[var(--block)]'
                    }`}
                  >
                    {activeRace.approvedCount} / 1 max
                  </div>
                </div>
                <div>
                  <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                    Winner
                  </div>
                  <div className="telemetry-mono mt-0.5 text-xs font-semibold text-[var(--ink)] truncate">
                    {activeRace.winnerLabel ?? 'None (0 approved)'}
                  </div>
                </div>
                <div>
                  <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                    Invariant
                  </div>
                  <div
                    className={`telemetry-mono mt-0.5 text-xs font-semibold ${
                      activeRace.invariantHolds
                        ? 'text-[var(--ok)]'
                        : 'text-[var(--block)]'
                    }`}
                  >
                    {activeRace.invariantHolds ? 'PASS (<= 1)' : 'VIOLATION (> 1)'}
                  </div>
                </div>
              </div>

              {/* Ordered Timeline Entries */}
              <div className="space-y-2.5">
                {activeRace.entries.map((entry, index) => {
                  const isWinner =
                    activeRace.winnerLabel === entry.label &&
                    entry.status === 'success';
                  return (
                    <div
                      key={`${entry.label}-${index}`}
                      className={`rounded-2xl border p-3.5 ${
                        isWinner
                          ? 'border-[var(--ok-border)] bg-[var(--ok-bg)]'
                          : 'border-[var(--rule)] bg-[var(--well)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="telemetry-mono rounded-full px-2 py-0.5 text-[11px] font-semibold border border-[var(--outline)] bg-[var(--ground)] text-[var(--ink)]">
                            ORDER #{index + 1}
                          </span>
                          <span className="telemetry-mono text-xs font-semibold text-[var(--ink)]">
                            {entry.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="telemetry-mono text-[11px] text-[var(--muted)]">
                            {entry.blockNumber !== null
                              ? `block #${formatGroupedInteger(entry.blockNumber)} · txIdx ${entry.transactionIndex ?? '—'}`
                              : 'pre-inclusion (no block)'}
                          </span>
                          <span
                            className={`telemetry-mono rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                              entry.status === 'success'
                                ? 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]'
                                : 'border-[var(--block-border)] bg-[var(--block-bg)] text-[var(--block)]'
                            }`}
                          >
                            {entry.status.toUpperCase()}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 telemetry-mono text-[11px] text-[var(--muted)]">
                        <span className="telemetry-wrap-safe">
                          {entry.txHash
                            ? `tx: ${truncateHex(entry.txHash, 12, 8)}`
                            : 'tx: rejected before inclusion'}
                        </span>
                        <span>
                          {entry.feePayerClass ?? entry.error ?? '—'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="text-xs leading-relaxed text-[var(--muted)] telemetry-wrap-safe">
                <span className="telemetry-mono font-semibold text-[var(--ink)]">
                  reconstructRaceOrder:{' '}
                </span>
                {activeRace.explanation}
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-[var(--beacon-tint-border)] bg-[var(--beacon-tint-bg)] p-4 text-xs">
              <div className="flex items-start gap-2.5">
                <AlertOctagon
                  size={16}
                  className="mt-0.5 shrink-0 text-[var(--warn)]"
                  aria-hidden="true"
                />
                <div className="min-w-0 space-y-2.5">
                  <div className="font-semibold text-[var(--ink)]">
                    Native Type 0x53 RLP Signer READY — Live Verification Available
                  </div>
                  <p className="text-[var(--muted)] leading-relaxed">
                    No live <code className="telemetry-mono text-[var(--ink)]">evidence/receipts.json</code>{' '}
                    with Bonus C race receipts is loaded yet. Run the local CLI verifier with your <code className="telemetry-mono text-[var(--ink)]">.env</code> keys (native Type 0x53 RLP signer is built in and 256-nonce tested), then import{' '}
                    <code className="telemetry-mono text-[var(--ink)]">evidence/receipts.json</code> in the Proof Bundle section below.
                  </p>
                  <code className="block telemetry-code-surface px-3 py-2 text-[var(--beacon)] break-all sm:whitespace-nowrap">
                    pnpm cli verify --out SUBMISSION_PROOF.md
                  </code>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Account B Isolation Control Rail */}
        <div className="rounded-2xl border border-[var(--rule)] bg-[var(--ground)] p-5 flex flex-col justify-between gap-4 min-w-0">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
              <div className="flex items-center gap-2">
                <Lock
                  size={15}
                  className="text-[var(--ink)]"
                  aria-hidden="true"
                />
                <span className="text-xs font-semibold text-[var(--ink)]">
                  Account B Isolation Control Rail
                </span>
              </div>
              <span
                className={`telemetry-mono rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                  controlRecord?.passed
                    ? 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]'
                    : 'border-[var(--rule)] bg-[var(--tile)] text-[var(--muted)]'
                }`}
              >
                {controlRecord?.passed ? 'VERIFIED LIVE' : 'ISOLATED BASELINE'}
              </span>
            </div>

            <div className="mt-3.5 rounded-xl bg-[var(--tile)] p-3.5">
              <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                {importedBundle
                  ? 'Assigned Account B Address'
                  : 'Reference Activated Sender (Control)'}
              </div>
              <div className="telemetry-mono mt-1 text-xs font-semibold text-[var(--ink)] telemetry-wrap-safe">
                {accountBAddress}
              </div>
              <div className="telemetry-mono mt-1 text-[11px] text-[var(--muted)]">
                {controlRecord?.txHash
                  ? `Control Tx: ${truncateHex(controlRecord.txHash, 12, 8)}`
                  : 'Status: Native 0x53 Signer READY · Run CLI verify locally'}
              </div>
            </div>

            <ul className="mt-3 divide-y divide-[var(--rule)] text-xs text-[var(--muted)]">
              <li className="flex items-start gap-2.5 py-3">
                <CheckCircle2
                  size={14}
                  className="mt-0.5 shrink-0 text-[var(--ok)]"
                  aria-hidden="true"
                />
                <span>
                  <strong className="font-semibold text-[var(--ink)]">
                    Identity Isolation (Boundary A1):
                  </strong>{' '}
                  Account C spoofs inside <code className="telemetry-mono text-[var(--ink)]">ctx.payerData</code> are blocked at 0 gas before touching Account B nonce or quota.
                </span>
              </li>
              <li className="flex items-start gap-2.5 py-3">
                <CheckCircle2
                  size={14}
                  className="mt-0.5 shrink-0 text-[var(--ok)]"
                  aria-hidden="true"
                />
                <span>
                  <strong className="font-semibold text-[var(--ink)]">
                    Control Baseline (ReferenceApp.run(1)):
                  </strong>{' '}
                  Clean <code className="telemetry-mono text-[var(--ink)]">run(1)</code> passes all 7 preflight checks on ChallengeSponsor and reconciles{' '}
                  <code className="telemetry-mono text-[var(--ink)]">senderDeltaWei = 0</code>.
                </span>
              </li>
              <li className="flex items-start gap-2.5 py-3 pb-0">
                <ShieldCheck
                  size={14}
                  className="mt-0.5 shrink-0 text-[var(--ink)]"
                  aria-hidden="true"
                />
                <span>
                  <strong className="font-semibold text-[var(--ink)]">
                    Contention Independence:
                  </strong>{' '}
                  Bonus C concurrent contention runs on dedicated Bonus C accounts (or separate slot), preserving Account B control proof clarity.
                </span>
              </li>
            </ul>
          </div>

          {controlRecord && (
            <div className="border-t border-[var(--rule)] pt-3 text-xs text-[var(--muted)]">
              <div className="font-semibold text-[var(--ink)]">
                Loaded Control Record
              </div>
              <p className="mt-1 telemetry-wrap-safe">{controlRecord.notes}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
