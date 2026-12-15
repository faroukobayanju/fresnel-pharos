'use client';

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { PHAROS_ATLANTIC } from '@pharos-flightcheck/sdk';
import { VERIFIED_RUN_METADATA } from '@/data/verifiedRun';
import {
  formatGroupedInteger,
  formatWeiToProsDisplay,
  truncateHex,
  type CockpitMode,
  type SerializedSponsorPoolSnapshot,
} from '@/lib/cockpitClient';

export interface TopTelemetryBarProps {
  mode: CockpitMode;
  onModeChange: (mode: CockpitMode) => void;
  pool: SerializedSponsorPoolSnapshot | null;
  poolLoading: boolean;
  poolError: string | null;
  lastUpdatedIso: string | null;
  onRefreshPool: () => void;
  hasImportedLiveBundle: boolean;
  importedAccountB?: string;
}

export function TopTelemetryBar({
  mode,
  onModeChange,
  pool,
  poolLoading,
  poolError,
  lastUpdatedIso,
  onRefreshPool,
  hasImportedLiveBundle,
  importedAccountB,
}: TopTelemetryBarProps) {
  const challengeCard = {
    label: 'ChallengeSponsor',
    address:
      pool?.challengeSponsor?.address ?? PHAROS_ATLANTIC.contracts.challengeSponsor,
    balanceWei:
      pool?.challengeSponsor?.lockedBalanceWei ?? pool?.challengeSponsor?.balanceWei,
    hasCode: pool?.challengeSponsor?.hasCode,
    subtext:
      pool?.challengeSponsor?.lockedBalanceWei !== undefined
        ? `locked vault${pool.challengeSponsor.paused ? ' · PAUSED' : ''}`
        : undefined,
  };

  const poolCards = [
    challengeCard,
    {
      label: 'SponsorRegistry',
      address: pool?.sponsorVault.address ?? PHAROS_ATLANTIC.contracts.sponsorRegistry,
      balanceWei: pool?.sponsorVault.balanceWei,
      hasCode: pool?.sponsorVault.hasCode,
      subtext: undefined,
    },
    {
      label: 'TargetedSponsor',
      address:
        pool?.targetedSponsor.address ?? PHAROS_ATLANTIC.contracts.targetedSponsor,
      balanceWei: pool?.targetedSponsor.balanceWei,
      hasCode: pool?.targetedSponsor.hasCode,
      subtext: undefined,
    },
    {
      label: 'FaucetSponsor',
      address:
        pool?.faucetSponsor.address ?? PHAROS_ATLANTIC.contracts.faucetSponsor,
      balanceWei: pool?.faucetSponsor.balanceWei,
      hasCode: pool?.faucetSponsor.hasCode,
      subtext: undefined,
    },
  ];

  const utcStamp = lastUpdatedIso
    ? `${lastUpdatedIso.slice(11, 19)} UTC`
    : 'Awaiting RPC';

  return (
    <div className="border-b border-[var(--rule)] bg-[var(--tile)]">
      <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 lg:px-10 space-y-3.5">
        {/* Status Indicators + Operating Mode Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--rule)] bg-[var(--well)] px-3 py-1.5">
              <span
                className="h-2 w-2 rounded-full bg-[var(--ok)] telemetry-led-pulse shrink-0"
                aria-hidden="true"
              />
              <span className="telemetry-mono text-xs font-medium text-[var(--ink)] whitespace-nowrap">
                Atlantic {PHAROS_ATLANTIC.chainId} ({PHAROS_ATLANTIC.chainIdHex})
              </span>
              <span className="text-[var(--outline)]" aria-hidden="true">
                ·
              </span>
              <span className="telemetry-mono text-xs font-semibold text-[var(--ink)] whitespace-nowrap">
                Type {PHAROS_ATLANTIC.txType}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--rule)] bg-[var(--well)] px-3 py-1.5">
              <Activity
                size={13}
                className="text-[var(--ok)] shrink-0"
                aria-hidden="true"
              />
              <span className="telemetry-mono text-xs text-[var(--muted)] whitespace-nowrap">
                Block
              </span>
              <span className="telemetry-mono text-xs font-semibold text-[var(--ink)] whitespace-nowrap">
                {poolLoading && !pool
                  ? 'Syncing...'
                  : pool
                    ? `#${formatGroupedInteger(pool.blockNumber)}`
                    : 'Offline'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
            <div
              role="group"
              aria-label="Cockpit Operating Mode"
              className="grid grid-cols-2 w-full sm:inline-flex sm:w-auto rounded-full border border-[var(--outline)] bg-[var(--well)] p-1"
            >
              <button
                type="button"
                aria-pressed={mode === 'instant-audit'}
                onClick={() => onModeChange('instant-audit')}
                className={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer min-w-0 text-center ${
                  mode === 'instant-audit'
                    ? 'bg-[var(--cta)] text-[var(--cta-ink)]'
                    : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                Instant Audit Mode
              </button>
              <button
                type="button"
                aria-pressed={mode === 'live-fire'}
                onClick={() => onModeChange('live-fire')}
                className={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer min-w-0 text-center ${
                  mode === 'live-fire'
                    ? 'bg-[var(--beacon)] text-[var(--beacon-ink)]'
                    : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                Live Fire Mode
              </button>
            </div>

            <button
              type="button"
              onClick={onRefreshPool}
              disabled={poolLoading}
              aria-label="Refresh Atlantic sponsor pool balances"
              className="fc-btn fc-btn-chip"
            >
              <RefreshCw
                size={13}
                className={poolLoading ? 'animate-spin' : ''}
                aria-hidden="true"
              />
              <span>{poolLoading ? 'Syncing' : 'Refresh Pool'}</span>
            </button>
          </div>
        </div>

        {/* Live Sponsor Balances Strip */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {poolCards.map((card) => (
            <div
              key={card.label}
              className="flex flex-col justify-between gap-1.5 rounded-2xl border border-[var(--rule)] bg-[var(--well)] px-3.5 py-2.5 min-w-0"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-xs font-semibold text-[var(--ink)] truncate">
                  {card.label}
                </span>
                {card.hasCode !== undefined && (
                  <span
                    className={`telemetry-mono shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      card.hasCode
                        ? 'bg-[var(--ok-bg)] text-[var(--ok)]'
                        : 'bg-[var(--tile)] text-[var(--muted)]'
                    }`}
                  >
                    {card.hasCode ? 'CODE' : 'EOA'}
                  </span>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-2 min-w-0">
                <span className="telemetry-mono text-[11px] text-[var(--muted)] truncate">
                  {truncateHex(card.address, 6, 4)}
                </span>
                <span className="telemetry-mono text-xs font-semibold text-[var(--ink)] whitespace-nowrap shrink-0">
                  {poolLoading && !pool
                    ? '...'
                    : formatWeiToProsDisplay(card.balanceWei, 4)}
                </span>
              </div>
              {card.subtext && (
                <div className="telemetry-mono text-[10px] text-[var(--muted)] truncate">
                  {card.subtext}
                </div>
              )}
            </div>
          ))}

          {/* RPC Source / Sync Timestamp */}
          <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-[var(--rule)] bg-[var(--well)] px-3.5 py-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold text-[var(--ink)] truncate">
                RPC Endpoint
              </span>
              <span className="telemetry-mono text-[10px] font-semibold text-[var(--muted)] whitespace-nowrap shrink-0">
                {utcStamp}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 min-w-0">
              <span className="telemetry-mono text-[11px] text-[var(--muted)] truncate">
                {pool?.rpcUrl ?? PHAROS_ATLANTIC.rpcUrl}
              </span>
              <span className="telemetry-mono text-[10px] text-[var(--muted)] whitespace-nowrap shrink-0">
                read-only
              </span>
            </div>
          </div>
        </div>

        {/* Pool Fetch Error Notice */}
        {poolError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--block-border)] bg-[var(--block-bg)] px-4 py-2.5 text-xs text-[var(--block)]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              <span className="telemetry-mono telemetry-wrap-safe">
                Pool telemetry error: {poolError}
              </span>
            </div>
            <button
              type="button"
              onClick={onRefreshPool}
              className="fc-btn fc-btn-chip"
            >
              Retry RPC
            </button>
          </div>
        )}

        {/* Mode Operational Banner */}
        {mode === 'live-fire' ? (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
              hasImportedLiveBundle
                ? 'border-[var(--ok-border)] bg-[var(--ok-bg)]'
                : 'border-[var(--beacon-tint-border)] bg-[var(--beacon-tint-bg)]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {hasImportedLiveBundle ? (
                <CheckCircle2
                  size={15}
                  className="mt-0.5 shrink-0 text-[var(--ok)]"
                  aria-hidden="true"
                />
              ) : (
                <Terminal
                  size={15}
                  className="mt-0.5 shrink-0 text-[var(--warn)]"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 text-xs">
                <div className="font-semibold text-[var(--ink)]">
                  {hasImportedLiveBundle
                    ? `Live-Fire Bundle Loaded — Account B ${truncateHex(importedAccountB ?? VERIFIED_RUN_METADATA.accountBReference, 8, 6)}`
                    : 'Native Type 0x53 RLP Signer READY — Live Verification Ready'}
                </div>
                <p className="mt-0.5 text-[var(--muted)]">
                  {hasImportedLiveBundle
                    ? 'Imported evidence/receipts.json is active across Concurrency Race Lab and Submission Proof Bundle.'
                    : 'Zero private keys are ever accepted in the browser. Local CLI signs canonical Type 0x53 RLP envelopes (256-nonce tested) against ChallengeSponsor; run verify and import evidence/receipts.json below.'}
                </p>
              </div>
            </div>
            <code className="telemetry-code-surface px-3 py-1.5 text-xs text-[var(--beacon)] break-all sm:whitespace-nowrap max-w-full min-w-0">
              pnpm cli verify --out SUBMISSION_PROOF.md
            </code>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--rule)] bg-[var(--well)] px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-[var(--muted)]">
              <ShieldCheck
                size={15}
                className="shrink-0 text-[var(--ok)]"
                aria-hidden="true"
              />
              <span>
                <strong className="font-semibold text-[var(--ink)]">
                  Instant Audit Mode:
                </strong>{' '}
                Zero keys required. All preflight checks and tx X-Ray inspections query live Atlantic Testnet v0.19.0 RPC (<code className="telemetry-mono text-[var(--ink)]">{PHAROS_ATLANTIC.chainId}</code> · {PHAROS_ATLANTIC.gasSymbol}).
              </span>
            </div>
            <span className="telemetry-mono rounded-full border border-[var(--ok-border)] bg-[var(--ok-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ok)] whitespace-normal sm:whitespace-nowrap">
              Native 0x53 RLP Signer: READY
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
