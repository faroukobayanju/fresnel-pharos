'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  PHAROS_ATLANTIC,
  type SubmissionProofBundle,
} from '@pharos-flightcheck/sdk';
import { SiteNav } from '@/components/SiteNav';
import { SiteFooter } from '@/components/SiteFooter';
import { CopyButton } from '@/components/CopyButton';
import { TopTelemetryBar } from '@/components/TopTelemetryBar';
import { PreflightSimulator } from '@/components/PreflightSimulator';
import { FeeAttributionXRay } from '@/components/FeeAttributionXRay';
import { ConcurrencyRaceLab } from '@/components/ConcurrencyRaceLab';
import { ProofBundlePanel } from '@/components/ProofBundlePanel';
import {
  truncateHex,
  type CockpitMode,
  type SerializedFeeAttributionReport,
  type SerializedGuardVerdict,
  type SerializedSponsorPoolSnapshot,
} from '@/lib/cockpitClient';

const CONTRACT_REGISTRY = [
  {
    name: 'ChallengeSponsor',
    role: 'Step 2 Primary Admission (300k maxGas)',
    address: PHAROS_ATLANTIC.contracts.challengeSponsor,
  },
  {
    name: 'ReferenceApp',
    role: 'run(uint256) 0xa444f5e9 Target',
    address: PHAROS_ATLANTIC.contracts.referenceApp,
  },
  {
    name: 'SponsorRegistry',
    role: 'PROS Vault Lock & Delay Registry',
    address: PHAROS_ATLANTIC.contracts.sponsorRegistry,
  },
  {
    name: 'TargetedSponsor',
    role: 'Legacy Challenge Admission',
    address: PHAROS_ATLANTIC.contracts.targetedSponsor,
  },
  {
    name: 'FaucetSponsor',
    role: 'Warmup Sponsor',
    address: PHAROS_ATLANTIC.contracts.faucetSponsor,
  },
] as const;

export default function MissionControlPage() {
  const [mode, setMode] = useState<CockpitMode>('instant-audit');
  const [pool, setPool] = useState<SerializedSponsorPoolSnapshot | null>(null);
  const [poolLoading, setPoolLoading] = useState<boolean>(true);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [lastUpdatedIso, setLastUpdatedIso] = useState<string | null>(null);

  const [latestVerdict, setLatestVerdict] = useState<{
    presetName: string;
    boundary: string;
    verdict: SerializedGuardVerdict;
  } | null>(null);
  const [latestInspection, setLatestInspection] =
    useState<SerializedFeeAttributionReport | null>(null);
  const [importedBundle, setImportedBundle] =
    useState<SubmissionProofBundle | null>(null);

  const poolAbortRef = useRef<AbortController | null>(null);

  const fetchPool = useCallback(async () => {
    poolAbortRef.current?.abort();
    const controller = new AbortController();
    poolAbortRef.current = controller;

    setPoolLoading(true);
    setPoolError(null);

    try {
      const res = await fetch('/api/pool', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = (await res.json()) as
        | SerializedSponsorPoolSnapshot
        | { error?: string };

      if (poolAbortRef.current !== controller || controller.signal.aborted) {
        return;
      }

      if (!res.ok) {
        throw new Error(
          (data as { error?: string }).error ??
            `Pool API failed with HTTP ${res.status}`,
        );
      }

      setPool(data as SerializedSponsorPoolSnapshot);
      setLastUpdatedIso(new Date().toISOString());
    } catch (err) {
      if (
        (err as { name?: string }).name === 'AbortError' ||
        poolAbortRef.current !== controller ||
        controller.signal.aborted
      ) {
        return;
      }
      setPoolError(
        err instanceof Error
          ? err.message
          : 'Unable to reach Pharos Atlantic pool telemetry.',
      );
    } finally {
      if (poolAbortRef.current === controller) {
        setPoolLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchPool();
    return () => poolAbortRef.current?.abort();
  }, [fetchPool]);

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--ground)]">
      <SiteNav />

      <TopTelemetryBar
        mode={mode}
        onModeChange={setMode}
        pool={pool}
        poolLoading={poolLoading}
        poolError={poolError}
        lastUpdatedIso={lastUpdatedIso}
        onRefreshPool={() => {
          void fetchPool();
        }}
        hasImportedLiveBundle={Boolean(importedBundle)}
        importedAccountB={importedBundle?.accountBAddress}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 lg:px-10 space-y-6">
        {/* Asymmetric Mission Brief + Live Atlantic Contract Registry */}
        <section
          aria-labelledby="mission-brief-heading"
          className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-stretch"
        >
          <div className="telemetry-panel p-5 sm:p-8 flex flex-col justify-between gap-5 min-w-0">
            <div>
              <h1
                id="mission-brief-heading"
                className="font-display text-2xl font-semibold tracking-[-0.03em] text-[var(--ink)] sm:text-[34px] leading-[1.1]"
              >
                Type 0x53 Preflight Firewall &amp; Wei-Level Fee Attribution
              </h1>
              <p className="mt-3 max-w-[64ch] text-sm sm:text-[15px] leading-relaxed text-[var(--muted)]">
                Block app-revert sponsor quota drains,{' '}
                <code className="telemetry-mono text-[var(--ink)]">
                  payerData
                </code>{' '}
                spoofs, and gas-cap lockups before signing — then reconcile exact sender vs. sponsor wei deltas that{' '}
                <code className="telemetry-mono text-[var(--ink)]">
                  atlantic.pharosscan.xyz
                </code>{' '}
                does not surface.
              </p>
            </div>

            <nav
              aria-label="Mission Control Sections"
              className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--rule)]"
            >
              <a href="#preflight" className="fc-btn fc-btn-chip">
                Preflight Guard
              </a>
              <a href="#xray" className="fc-btn fc-btn-chip">
                Fee X-Ray
              </a>
              <a href="#concurrency" className="fc-btn fc-btn-chip">
                Concurrency Lab
              </a>
              <a href="#proof" className="fc-btn fc-btn-chip">
                Proof Bundle
              </a>
            </nav>
          </div>

          {/* Contract Registry Table */}
          <div className="telemetry-panel p-5 sm:p-6 min-w-0 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
              <span className="text-xs font-semibold text-[var(--ink)]">
                Verified Atlantic Contract Registry
              </span>
              <span className="telemetry-mono rounded-full bg-[var(--ok-bg)] border border-[var(--ok-border)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ok)]">
                willPay: {PHAROS_ATLANTIC.willPaySelector}
              </span>
            </div>

            <div className="mt-2 divide-y divide-[var(--rule)]">
              {CONTRACT_REGISTRY.map((entry) => (
                <div
                  key={entry.name}
                  className="py-2.5 flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="telemetry-mono text-xs font-semibold text-[var(--ink)]">
                        {entry.name}
                      </span>
                      <span className="text-[11px] text-[var(--muted)]">
                        {entry.role}
                      </span>
                    </div>
                    <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                      {truncateHex(entry.address, 10, 8)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={`${PHAROS_ATLANTIC.explorerUrl}/address/${entry.address}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`View ${entry.name} on Atlantic Explorer`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--well)] text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] transition-colors"
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                    <CopyButton
                      value={entry.address}
                      label="Copy"
                      ariaLabel={`Copy ${entry.name} address`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <PreflightSimulator onVerdictUpdated={setLatestVerdict} />

        <FeeAttributionXRay onReportLoaded={setLatestInspection} />

        <ConcurrencyRaceLab importedBundle={importedBundle} />

        <ProofBundlePanel
          pool={pool}
          latestVerdict={latestVerdict}
          latestInspection={latestInspection}
          importedBundle={importedBundle}
          onImportBundle={setImportedBundle}
        />
      </main>

      <SiteFooter />
    </div>
  );
}
