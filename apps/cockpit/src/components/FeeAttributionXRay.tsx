'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Search,
} from 'lucide-react';
import { PHAROS_ATLANTIC } from '@pharos-flightcheck/sdk';
import { VERIFIED_ATLANTIC_SAMPLES } from '@/data/verifiedRun';
import {
  formatGroupedInteger,
  formatSignedWei,
  formatWeiToProsDisplay,
  truncateHex,
  type SerializedFeeAttributionReport,
} from '@/lib/cockpitClient';

export interface FeeAttributionXRayProps {
  onReportLoaded?: (report: SerializedFeeAttributionReport | null) => void;
}

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

function getFeePayerBadgeStyle(
  feePayerClass: SerializedFeeAttributionReport['feePayerClass'],
) {
  switch (feePayerClass) {
    case 'SPONSOR_PAID_SUCCESS':
      return 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]';
    case 'SPONSOR_PAID_REVERT_DRAIN':
      return 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]';
    case 'SENDER_PAID_DIRECT_OR_REJECTED':
      return 'border-[var(--block-border)] bg-[var(--block-bg)] text-[var(--block)]';
    case 'INCONCLUSIVE_LOGS_ONLY':
    default:
      return 'border-[var(--beacon-tint-border)] bg-[var(--beacon-tint-bg)] text-[var(--beacon-ink)]';
  }
}

export function FeeAttributionXRay({ onReportLoaded }: FeeAttributionXRayProps) {
  const defaultSample = VERIFIED_ATLANTIC_SAMPLES[0]!;
  const [txHashInput, setTxHashInput] = useState<string>(defaultSample.txHash);
  const [inputError, setInputError] = useState<string | null>(null);
  const [report, setReport] = useState<SerializedFeeAttributionReport | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const inspectHash = useCallback(
    async (rawHash: string) => {
      const trimmed = rawHash.trim();
      if (!TX_HASH_RE.test(trimmed)) {
        abortRef.current?.abort();
        abortRef.current = null;
        setLoading(false);
        setReport(null);
        onReportLoaded?.(null);
        setInputError(
          'Enter a valid 66-character 0x-prefixed Atlantic transaction hash.',
        );
        return;
      }

      setInputError(null);
      setRpcError(null);
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);

      try {
        const res = await fetch(
          `/api/inspect?txHash=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        const data = (await res.json()) as
          | SerializedFeeAttributionReport
          | { error?: string };

        if (abortRef.current !== controller || controller.signal.aborted) {
          return;
        }

        if (!res.ok) {
          throw new Error(
            (data as { error?: string }).error ??
              `Inspection failed with HTTP ${res.status}`,
          );
        }

        const parsed = data as SerializedFeeAttributionReport;
        setReport(parsed);
        onReportLoaded?.(parsed);
      } catch (err) {
        if (
          (err as { name?: string }).name === 'AbortError' ||
          abortRef.current !== controller ||
          controller.signal.aborted
        ) {
          return;
        }
        setReport(null);
        onReportLoaded?.(null);
        setRpcError(
          err instanceof Error
            ? err.message
            : 'Unable to inspect transaction on Atlantic RPC.',
        );
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [onReportLoaded],
  );

  useEffect(() => {
    void inspectHash(defaultSample.txHash);
    return () => abortRef.current?.abort();
    // Initial live Atlantic X-Ray load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matchedSample = report
    ? VERIFIED_ATLANTIC_SAMPLES.find(
        (s) => s.txHash.toLowerCase() === report.txHash.toLowerCase(),
      )
    : undefined;

  return (
    <section
      id="xray"
      aria-labelledby="xray-heading"
      className="telemetry-panel scroll-mt-24 p-5 sm:p-8"
    >
      {/* Header (no uppercase eyebrow above h2) */}
      <div className="border-b border-[var(--rule)] pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2
            id="xray-heading"
            className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)] sm:text-[28px]"
          >
            Wei-Level Fee-Attribution X-Ray
          </h2>
          <span className="telemetry-mono rounded-full bg-[var(--beacon)] px-3 py-1 text-xs font-semibold text-[var(--beacon-ink)]">
            Solves Pharosscan Blind Spot
          </span>
        </div>
        <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-[var(--muted)]">
          Paste any Pharos Atlantic Testnet transaction hash to decode Type{' '}
          <code className="telemetry-mono text-[var(--ink)]">0x53</code>{' '}
          sponsorship logs, <code className="telemetry-mono text-[var(--ink)]">willPay(ctx)</code>{' '}
          8-field calldata, and sender vs. sponsor wei balance deltas live via{' '}
          <code className="telemetry-mono text-[var(--ink)]">GET /api/inspect</code>.
        </p>
      </div>

      {/* Input Bar + Sample Chips */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void inspectHash(txHashInput);
        }}
        className="mt-5"
      >
        <label
          htmlFor="xray-tx-hash"
          className="block telemetry-mono text-xs font-medium text-[var(--ink)] mb-1.5"
        >
          Atlantic Transaction Hash (66-char 0x hex)
        </label>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
          <input
            id="xray-tx-hash"
            type="text"
            value={txHashInput}
            onChange={(e) => {
              setTxHashInput(e.target.value);
              if (inputError) setInputError(null);
            }}
            onBlur={() => {
              if (txHashInput.trim() && !TX_HASH_RE.test(txHashInput.trim())) {
                setInputError(
                  'Expected a 66-character 0x-prefixed hex transaction hash.',
                );
              }
            }}
            aria-invalid={Boolean(inputError)}
            aria-describedby="xray-input-helper"
            placeholder="0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b"
            className="fc-input flex-1"
            spellCheck={false}
          />
          <button
            type="submit"
            disabled={loading}
            className="fc-btn fc-btn-primary shrink-0"
          >
            <Search size={14} aria-hidden="true" />
            <span>{loading ? 'Inspecting...' : 'Inspect Tx'}</span>
          </button>
        </div>

        <div
          id="xray-input-helper"
          className="mt-1.5 min-h-[1.25rem] telemetry-mono text-xs"
        >
          {inputError ? (
            <span className="text-[var(--block)]">{inputError}</span>
          ) : rpcError ? (
            <span className="text-[var(--block)]">{rpcError}</span>
          ) : (
            <span className="text-[var(--muted)]">
              Queries live Atlantic RPC eth_getTransactionByHash, eth_getTransactionReceipt, and historical block balances when available.
            </span>
          )}
        </div>

        {/* 1-Click Verified Atlantic Sample Chips */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="telemetry-mono text-xs font-medium text-[var(--muted)]">
            Verified Atlantic Samples:
          </span>
          {VERIFIED_ATLANTIC_SAMPLES.map((sample) => {
            const active =
              txHashInput.trim().toLowerCase() === sample.txHash.toLowerCase();
            return (
              <button
                key={sample.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTxHashInput(sample.txHash);
                  void inspectHash(sample.txHash);
                }}
                className={`fc-btn fc-btn-chip min-w-0 max-w-full whitespace-normal sm:whitespace-nowrap text-left ${
                  active
                    ? '!border-[var(--beacon)] !bg-[var(--beacon)] !text-[var(--beacon-ink)]'
                    : ''
                }`}
              >
                <span>{sample.label}</span>
              </button>
            );
          })}
        </div>
      </form>

      {/* Live Inspection Report */}
      {report && (
        <div className="mt-6 space-y-5">
          {/* Status + Attribution Badges + Explorer Link */}
          <div className="telemetry-subpanel p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rule)] pb-4">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="telemetry-mono rounded-full px-3 py-1 text-xs font-semibold border border-[var(--outline)] bg-[var(--well)] text-[var(--ink)]">
                  TYPE {report.txType}
                </span>
                <span
                  className={`telemetry-mono rounded-full px-3 py-1 text-xs font-semibold border ${
                    report.status === 'success'
                      ? 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]'
                      : report.status === 'reverted'
                        ? 'border-[var(--block-border)] bg-[var(--block-bg)] text-[var(--block)]'
                        : 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]'
                  }`}
                >
                  STATUS: {report.status.toUpperCase()}
                </span>
                <span
                  className={`telemetry-mono rounded-full px-3 py-1 text-xs font-semibold border ${getFeePayerBadgeStyle(report.feePayerClass)}`}
                >
                  {report.feePayerClass}
                </span>
                <span className="telemetry-mono rounded-full px-3 py-1 text-xs font-medium border border-[var(--rule)] bg-[var(--well)] text-[var(--muted)]">
                  evidenceSource: {report.evidenceSource}
                </span>
              </div>

              <a
                href={report.explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="fc-btn fc-btn-chip"
              >
                <span>atlantic.pharosscan.xyz</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>

            {/* Metadata Strip (typographic columns, no nested card clutter) */}
            <div className="mt-4 grid grid-cols-1 gap-4 border-b border-[var(--rule)] pb-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="min-w-0">
                <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                  Tx Hash
                </div>
                <div className="telemetry-mono mt-0.5 text-xs font-medium text-[var(--ink)] telemetry-wrap-safe">
                  {report.txHash}
                </div>
              </div>

              <div>
                <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                  Block / Tx Index
                </div>
                <div className="telemetry-mono mt-0.5 text-xs font-semibold text-[var(--ink)]">
                  {report.blockNumber !== null
                    ? `#${formatGroupedInteger(report.blockNumber)} · idx ${report.transactionIndex ?? '—'}`
                    : 'Pending'}
                </div>
              </div>

              <div className="min-w-0">
                <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                  Sponsor Contract
                </div>
                <div className="telemetry-mono mt-0.5 text-xs font-medium text-[var(--ink)] telemetry-wrap-safe">
                  {report.sponsor ?? 'None detected'}
                </div>
              </div>

              <div className="min-w-0">
                <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                  Target Contract
                </div>
                <div className="telemetry-mono mt-0.5 text-xs font-medium text-[var(--ink)] telemetry-wrap-safe">
                  {report.target ?? report.to ?? '—'}
                </div>
              </div>
            </div>

            {/* Sponsor vs Sender Wei-Flow Waterfall */}
            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="text-xs font-semibold text-[var(--ink)]">
                  Sponsor vs. Sender Wei-Flow Waterfall
                </span>
                <span
                  className={`telemetry-mono rounded-full px-3 py-0.5 text-[11px] font-semibold border ${
                    report.quotaDrainedOnRevert
                      ? 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]'
                      : 'border-[var(--rule)] bg-[var(--well)] text-[var(--muted)]'
                  }`}
                >
                  quotaDrainedOnRevert: {String(report.quotaDrainedOnRevert)}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-stretch">
                {/* Step 1: Total Execution Fee */}
                <div className="rounded-2xl border border-[var(--rule)] bg-[var(--well)] p-4 flex flex-col justify-between">
                  <div>
                    <div className="telemetry-mono text-[11px] font-medium text-[var(--muted)]">
                      1. Total Execution Fee
                    </div>
                    <div className="telemetry-mono mt-1 text-lg font-semibold text-[var(--ink)]">
                      {formatGroupedInteger(report.totalFeeWei)} wei
                    </div>
                    <div className="telemetry-mono text-xs text-[var(--muted)]">
                      {formatWeiToProsDisplay(report.totalFeeWei, 8)}
                    </div>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-[var(--rule)] telemetry-mono text-[11px] text-[var(--muted)]">
                    {formatGroupedInteger(report.gasUsed)} gas ×{' '}
                    {formatGroupedInteger(report.effectiveGasPrice)} wei
                  </div>
                </div>

                <div className="hidden lg:flex items-center justify-center text-[var(--faint)]">
                  <ArrowRight size={16} aria-hidden="true" />
                </div>

                {/* Step 2: Sender Balance Delta */}
                <div className="rounded-2xl border border-[var(--rule)] bg-[var(--well)] p-4 flex flex-col justify-between min-w-0">
                  <div>
                    <div className="telemetry-mono text-[11px] font-medium text-[var(--muted)]">
                      2. Sender Balance Delta
                    </div>
                    <div
                      className={`telemetry-mono mt-1 text-lg font-semibold ${
                        report.senderDeltaWei === '0'
                          ? 'text-[var(--ok)]'
                          : report.senderDeltaWei === null
                            ? 'text-[var(--muted)]'
                            : 'text-[var(--block)]'
                      }`}
                    >
                      {formatSignedWei(report.senderDeltaWei)}
                    </div>
                    <div className="telemetry-mono text-[11px] text-[var(--muted)] truncate">
                      sender: {truncateHex(report.senderBalance.address, 8, 6)}
                    </div>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-[var(--rule)] telemetry-mono text-[11px] text-[var(--muted)]">
                    {report.senderBalance.beforeWei !== null
                      ? `${formatGroupedInteger(report.senderBalance.beforeWei)} -> ${formatGroupedInteger(report.senderBalance.afterWei)}`
                      : 'before/after: null (non-archive RPC)'}
                  </div>
                </div>

                <div className="hidden lg:flex items-center justify-center text-[var(--faint)]">
                  <ArrowRight size={16} aria-hidden="true" />
                </div>

                {/* Step 3: Sponsor / Vault Delta */}
                <div className="rounded-2xl border border-[var(--rule)] bg-[var(--well)] p-4 flex flex-col justify-between min-w-0">
                  <div>
                    <div className="telemetry-mono text-[11px] font-medium text-[var(--muted)]">
                      3. Sponsor Pool Delta
                    </div>
                    <div
                      className={`telemetry-mono mt-1 text-lg font-semibold ${
                        report.sponsorDeltaMatchesFee
                          ? report.quotaDrainedOnRevert
                            ? 'text-[var(--warn)]'
                            : 'text-[var(--ok)]'
                          : 'text-[var(--muted)]'
                      }`}
                    >
                      {formatSignedWei(report.sponsorBalance?.deltaWei)}
                    </div>
                    <div className="telemetry-mono text-[11px] text-[var(--muted)] truncate">
                      vault:{' '}
                      {report.sponsorBalance
                        ? truncateHex(report.sponsorBalance.address, 8, 6)
                        : 'unmeasured'}
                    </div>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-[var(--rule)] telemetry-mono text-[11px] text-[var(--muted)]">
                    sponsorDeltaMatchesFee:{' '}
                    {report.sponsorDeltaMatchesFee === null
                      ? 'null'
                      : String(report.sponsorDeltaMatchesFee)}
                  </div>
                </div>
              </div>
            </div>

            {/* Honest Non-Archive + Confirmed Sample Reference */}
            {report.evidenceSource === 'receipt-logs-only' && (
              <div className="mt-4 rounded-2xl border border-[var(--beacon-tint-border)] bg-[var(--beacon-tint-bg)] p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    size={15}
                    className="mt-0.5 shrink-0 text-[var(--warn)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--ink)]">
                      Honest RPC Boundary: Non-Archive State Fallback
                    </div>
                    <p className="mt-0.5 text-[var(--muted)] leading-relaxed">
                      Public Atlantic RPC does not serve historical balances at{' '}
                      <code className="telemetry-mono text-[var(--ink)]">blockNumber - 1</code>. Fresnel reports{' '}
                      <code className="telemetry-mono text-[var(--ink)]">null</code> deltas rather than fabricating numbers. In{' '}
                      <code className="telemetry-mono text-[var(--ink)]">pnpm cli verify</code> live execution, Fresnel captures exact pre/post snapshots (<code className="telemetry-mono text-[var(--ink)]">evidenceSource: live-snapshot</code>).
                    </p>
                  </div>
                </div>
              </div>
            )}

            {matchedSample?.observedTotalFeeWei && (
              <div className="mt-4 rounded-2xl border border-[var(--ok-border)] bg-[var(--ok-bg)] p-3.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2
                    size={15}
                    className="mt-0.5 shrink-0 text-[var(--ok)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--ink)]">
                      Confirmed Atlantic Baseline Reference ({matchedSample.label})
                    </div>
                    <p className="mt-0.5 text-[var(--muted)] leading-relaxed">
                      {matchedSample.summary}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Narrative */}
            <p className="mt-4 border-t border-[var(--rule)] pt-3.5 text-xs leading-relaxed text-[var(--muted)] telemetry-wrap-safe">
              {report.narrative}
            </p>
          </div>

          {/* Decoded Log 0 & Decoded 8-Field PaymentContext */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            {/* Decoded TargetedSponsor Log 0 / ChallengeSponsor QuotaReserved */}
            <div className="rounded-2xl border border-[var(--rule)] bg-[var(--ground)] p-5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
                <span className="text-xs font-semibold text-[var(--ink)]">
                  {report.decodedQuotaReserved
                    ? 'Decoded Event (ChallengeSponsor QuotaReserved)'
                    : 'Decoded Log 0 (TargetedSponsor)'}
                </span>
                <span className="telemetry-mono text-[11px] text-[var(--muted)]">
                  {truncateHex(
                    report.decodedQuotaReserved
                      ? PHAROS_ATLANTIC.quotaReservedLogTopic0
                      : PHAROS_ATLANTIC.targetedSponsorLogTopic0,
                    10,
                    6,
                  )}
                </span>
              </div>

              {report.decodedQuotaReserved ? (
                <dl className="mt-3 divide-y divide-[var(--rule)] telemetry-mono text-xs">
                  <div className="py-2.5 first:pt-0 flex flex-col gap-0.5">
                    <dt className="text-[11px] text-[var(--muted)]">
                      sponsor
                    </dt>
                    <dd className="font-medium text-[var(--ink)] telemetry-wrap-safe">
                      {report.decodedQuotaReserved.sponsor}
                    </dd>
                  </div>
                  <div className="py-2.5 flex flex-col gap-0.5">
                    <dt className="text-[11px] text-[var(--muted)]">
                      topic1 · sender
                    </dt>
                    <dd className="font-medium text-[var(--ink)] telemetry-wrap-safe">
                      {report.decodedQuotaReserved.sender}
                    </dd>
                  </div>
                  <div className="py-2.5 flex flex-col gap-0.5">
                    <dt className="text-[11px] text-[var(--muted)]">
                      topic2 · nonce
                    </dt>
                    <dd className="font-medium text-[var(--ink)]">
                      {formatGroupedInteger(report.decodedQuotaReserved.nonce)}
                    </dd>
                  </div>
                  <div className="grid grid-cols-2 gap-4 pt-3">
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">
                        reservedWei
                      </dt>
                      <dd className="mt-0.5 font-semibold text-[var(--ok)] telemetry-wrap-safe">
                        {formatGroupedInteger(report.decodedQuotaReserved.reservedWei)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">
                        remainingWei
                      </dt>
                      <dd className="mt-0.5 font-semibold text-[var(--ink)] telemetry-wrap-safe">
                        {formatGroupedInteger(report.decodedQuotaReserved.remainingWei)}
                      </dd>
                    </div>
                  </div>
                </dl>
              ) : report.decodedLog ? (
                <dl className="mt-3 divide-y divide-[var(--rule)] telemetry-mono text-xs">
                  <div className="py-2.5 first:pt-0 flex flex-col gap-0.5">
                    <dt className="text-[11px] text-[var(--muted)]">
                      sponsor
                    </dt>
                    <dd className="font-medium text-[var(--ink)] telemetry-wrap-safe">
                      {report.decodedLog.sponsor}
                    </dd>
                  </div>
                  <div className="py-2.5 flex flex-col gap-0.5">
                    <dt className="text-[11px] text-[var(--muted)]">
                      topic1 · sender
                    </dt>
                    <dd className="font-medium text-[var(--ink)] telemetry-wrap-safe">
                      {report.decodedLog.sender}
                    </dd>
                  </div>
                  <div className="py-2.5 flex flex-col gap-0.5">
                    <dt className="text-[11px] text-[var(--muted)]">
                      topic2 · target
                    </dt>
                    <dd className="font-medium text-[var(--ink)] telemetry-wrap-safe">
                      {report.decodedLog.target}
                    </dd>
                  </div>
                  <div className="grid grid-cols-2 gap-4 pt-3">
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">
                        feeOrFlag
                      </dt>
                      <dd className="mt-0.5 font-semibold text-[var(--ok)]">
                        {formatGroupedInteger(report.decodedLog.feeOrFlag)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">
                        gasLimit
                      </dt>
                      <dd className="mt-0.5 font-semibold text-[var(--ink)]">
                        {formatGroupedInteger(report.decodedLog.gasLimit)}
                      </dd>
                    </div>
                  </div>
                </dl>
              ) : (
                <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">
                  No <code className="telemetry-mono text-[var(--ink)]">TargetedSponsor</code> Log 0 or <code className="telemetry-mono text-[var(--ink)]">ChallengeSponsor</code>{' '}
                  <code className="telemetry-mono text-[var(--ink)]">QuotaReserved</code> event topic matched on this transaction receipt.
                </p>
              )}
            </div>

            {/* Decoded 8-Field PaymentContext (willPay) */}
            <div className="rounded-2xl border border-[var(--rule)] bg-[var(--ground)] p-5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
                <span className="text-xs font-semibold text-[var(--ink)]">
                  Decoded 8-Field PaymentContext ({PHAROS_ATLANTIC.willPaySelector})
                </span>
                <span className="telemetry-mono text-[11px] text-[var(--muted)]">
                  willPay(PaymentContext)
                </span>
              </div>

              {report.decodedWillPay ? (
                <div className="mt-3 space-y-3 telemetry-mono text-xs">
                  <div className="grid grid-cols-2 gap-3 border-b border-[var(--rule)] pb-3 sm:grid-cols-3">
                    <div>
                      <div className="text-[11px] text-[var(--muted)]">
                        1. chainId
                      </div>
                      <div className="font-semibold text-[var(--ink)]">
                        {report.decodedWillPay.chainId}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted)]">
                        3. nonce
                      </div>
                      <div className="font-semibold text-[var(--ink)]">
                        {report.decodedWillPay.nonce}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted)]">
                        4. gasLimit
                      </div>
                      <div className="font-semibold text-[var(--ink)]">
                        {formatGroupedInteger(report.decodedWillPay.gasLimit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted)]">
                        5. maxFeePerGas
                      </div>
                      <div className="font-semibold text-[var(--ink)]">
                        {formatGroupedInteger(report.decodedWillPay.maxFeePerGas)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted)]">
                        6. maxPriorityFee
                      </div>
                      <div className="font-semibold text-[var(--ink)]">
                        {formatGroupedInteger(
                          report.decodedWillPay.maxPriorityFeePerGas,
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--muted)]">
                        7. calls count
                      </div>
                      <div className="font-semibold text-[var(--ink)]">
                        {report.decodedWillPay.calls.length}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-[var(--muted)]">
                      2. sender
                    </div>
                    <div className="mt-0.5 font-medium text-[var(--ink)] telemetry-wrap-safe">
                      {report.decodedWillPay.sender}
                    </div>
                  </div>

                  {report.decodedWillPay.calls[0] && (
                    <div className="telemetry-code-surface p-3">
                      <div className="text-[10px] text-[#A9A59B] telemetry-wrap-safe">
                        7. calls[0] -&gt; {report.decodedWillPay.calls[0].to} (value=
                        {report.decodedWillPay.calls[0].value} wei)
                      </div>
                      <div className="mt-1 text-[var(--beacon)] telemetry-wrap-safe">
                        {report.decodedWillPay.calls[0].data}
                      </div>
                    </div>
                  )}

                  <div className="telemetry-code-surface p-3">
                    <div className="text-[10px] text-[#A9A59B]">
                      8. payerData
                    </div>
                    <div className="mt-1 text-[var(--code-ink)] telemetry-wrap-safe">
                      {report.decodedWillPay.payerData}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--muted)]">
                  <p>
                    This transaction&apos;s outer calldata did not invoke{' '}
                    <code className="telemetry-mono text-[var(--ink)]">
                      willPay(PaymentContext)
                    </code>{' '}
                    (<code className="telemetry-mono text-[var(--ink)]">{PHAROS_ATLANTIC.willPaySelector}</code>) directly (native Type 0x53 envelopes encode calls in the transaction payload).
                  </p>
                  <p>
                    Select the{' '}
                    <strong className="font-semibold text-[var(--ink)]">
                      willPay(PaymentContext) ABI Reference
                    </strong>{' '}
                    sample above to inspect all 8 live-decoded Atlantic fields.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
