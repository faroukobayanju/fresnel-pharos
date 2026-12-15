'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { PHAROS_ATLANTIC } from '@pharos-flightcheck/sdk';
import {
  formatGroupedInteger,
  formatWeiToProsDisplay,
  truncateHex,
  type SerializedSponsorPoolSnapshot,
} from '@/lib/cockpitClient';
import { CopyButton } from './CopyButton';

interface PoolStoreState {
  pool: SerializedSponsorPoolSnapshot | null;
  loading: boolean;
  error: string | null;
}

let storeState: PoolStoreState = {
  pool: null,
  loading: true,
  error: null,
};
let activePromise: Promise<void> | null = null;
const listeners = new Set<(state: PoolStoreState) => void>();

function emitState() {
  for (const listener of listeners) {
    listener({ ...storeState });
  }
}

async function fetchAtlanticPool(force = false): Promise<void> {
  if (activePromise && !force) {
    return activePromise;
  }

  storeState = { ...storeState, loading: true, error: null };
  emitState();

  const request = (async () => {
    try {
      const res = await fetch('/api/pool', { cache: 'no-store' });
      const data = (await res.json()) as
        | SerializedSponsorPoolSnapshot
        | { error?: string };

      if (!res.ok) {
        throw new Error(
          (data as { error?: string }).error ??
            `Pool API failed with HTTP ${res.status}`,
        );
      }

      storeState = {
        pool: data as SerializedSponsorPoolSnapshot,
        loading: false,
        error: null,
      };
    } catch (err) {
      storeState = {
        pool: storeState.pool,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to reach Atlantic RPC.',
      };
    } finally {
      activePromise = null;
      emitState();
    }
  })();

  activePromise = request;
  return request;
}

function useSharedAtlanticPool() {
  const [state, setState] = useState<PoolStoreState>(storeState);

  useEffect(() => {
    listeners.add(setState);
    if (!storeState.pool && !activePromise) {
      void fetchAtlanticPool(false);
    } else {
      setState({ ...storeState });
    }
    return () => {
      listeners.delete(setState);
    };
  }, []);

  return {
    ...state,
    refresh: () => void fetchAtlanticPool(true),
  };
}

/**
 * Compact live Atlantic 688689 + block height pill for the landing hero.
 */
export function LandingHeroStatusPill() {
  const { pool, loading, error } = useSharedAtlanticPool();

  return (
    <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[var(--rule)] bg-[var(--tile)] px-3.5 py-1.5 text-xs font-medium text-[var(--ink)] telemetry-mono">
      <span
        className={`h-2 w-2 rounded-full shrink-0 ${
          error
            ? 'bg-[var(--warn)]'
            : 'bg-[var(--ok)] telemetry-led-pulse'
        }`}
        aria-hidden="true"
      />
      <span>Atlantic {PHAROS_ATLANTIC.chainId}</span>
      <span className="text-[var(--outline)]" aria-hidden="true">
        ·
      </span>
      <span className="text-[var(--muted)]">
        {loading && !pool
          ? 'Syncing live block…'
          : pool
            ? `Block #${formatGroupedInteger(pool.blockNumber)}`
            : 'RPC standby'}
      </span>
    </div>
  );
}

const VERIFIED_CONTRACTS = [
  {
    key: 'challengeSponsor',
    name: 'ChallengeSponsor',
    role: 'Step 2 primary admission (300k gas cap)',
    address: PHAROS_ATLANTIC.contracts.challengeSponsor,
  },
  {
    key: 'referenceApp',
    name: 'ReferenceApp',
    role: 'run(uint256) 0xa444f5e9 target',
    address: PHAROS_ATLANTIC.contracts.referenceApp,
  },
  {
    key: 'sponsorRegistry',
    name: 'SponsorRegistry',
    role: 'PROS vault lock & withdrawal delay',
    address: PHAROS_ATLANTIC.contracts.sponsorRegistry,
  },
  {
    key: 'targetedSponsor',
    name: 'TargetedSponsor',
    role: 'Legacy challenge sponsor admission',
    address: PHAROS_ATLANTIC.contracts.targetedSponsor,
  },
  {
    key: 'faucetSponsor',
    name: 'FaucetSponsor',
    role: 'Warmup sponsor contract',
    address: PHAROS_ATLANTIC.contracts.faucetSponsor,
  },
  {
    key: 'legacyReferenceApp',
    name: 'Legacy ReferenceApp',
    role: 'mint(uint256) legacy target',
    address: PHAROS_ATLANTIC.contracts.legacyReferenceApp,
  },
] as const;

export function LandingLiveStrip() {
  const { pool, loading, error, refresh } = useSharedAtlanticPool();

  const balanceFor = (key: (typeof VERIFIED_CONTRACTS)[number]['key']) => {
    if (!pool) return null;
    if (key === 'challengeSponsor') {
      return pool.challengeSponsor?.lockedBalanceWei ?? pool.challengeSponsor?.balanceWei ?? null;
    }
    if (key === 'sponsorRegistry') return pool.sponsorVault.balanceWei;
    if (key === 'targetedSponsor') return pool.targetedSponsor.balanceWei;
    if (key === 'faucetSponsor') return pool.faucetSponsor.balanceWei;
    return null;
  };

  const challengeLockedWei =
    pool?.challengeSponsor?.lockedBalanceWei ?? pool?.sponsorVault.balanceWei;

  return (
    <section
      aria-labelledby="atlantic-live-strip-heading"
      className="mx-auto max-w-[1000px] px-5 pb-16"
    >
      <div className="rounded-3xl bg-[var(--tile)] p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--rule)] pb-5">
          <div className="min-w-0">
            <h2
              id="atlantic-live-strip-heading"
              className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)]"
            >
              Live Atlantic Pool &amp; Verified Contracts
            </h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Queried directly from{' '}
              <code className="telemetry-mono text-[var(--ink)]">
                /api/pool
              </code>{' '}
              against Pharos Atlantic Testnet ({PHAROS_ATLANTIC.chainId}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="rounded-2xl bg-[var(--well)] px-4 py-2 border border-[var(--rule)]">
              <div className="text-[11px] font-medium text-[var(--muted)]">
                ChallengeSponsor Vault Lock
              </div>
              <div className="telemetry-mono text-base font-semibold text-[var(--ink)]">
                {loading && !pool
                  ? 'Syncing…'
                  : pool
                    ? formatWeiToProsDisplay(challengeLockedWei, 4)
                    : error
                      ? 'Unavailable'
                      : '—'}
              </div>
            </div>

            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="fc-btn fc-btn-chip"
            >
              <RefreshCw
                size={13}
                className={loading ? 'animate-spin' : ''}
                aria-hidden="true"
              />
              <span>{loading ? 'Syncing' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div
            role="status"
            className="mt-4 rounded-2xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-2.5 text-xs text-[var(--warn)] telemetry-mono"
          >
            Live RPC notice: {error}
          </div>
        )}

        <div className="mt-4 divide-y divide-[var(--rule)]">
          {VERIFIED_CONTRACTS.map((item) => {
            const balWei = balanceFor(item.key);
            return (
              <div
                key={item.name}
                className="py-3.5 first:pt-1 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="telemetry-mono text-sm font-semibold text-[var(--ink)]">
                      {item.name}
                    </span>
                    <span className="text-xs text-[var(--muted)]">
                      {item.role}
                    </span>
                    {balWei !== null && (
                      <span className="telemetry-mono rounded-full bg-[var(--well)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink)] border border-[var(--rule)]">
                        {item.key === 'challengeSponsor' &&
                        pool?.challengeSponsor?.lockedBalanceWei !== undefined
                          ? `${formatWeiToProsDisplay(balWei, 4)} locked`
                          : formatWeiToProsDisplay(balWei, 4)}
                      </span>
                    )}
                  </div>
                  <div className="telemetry-mono mt-0.5 text-xs text-[var(--muted)] telemetry-wrap-safe">
                    <span className="hidden sm:inline">{item.address}</span>
                    <span className="sm:hidden">
                      {truncateHex(item.address, 12, 10)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <CopyButton
                    value={item.address}
                    label="Copy"
                    ariaLabel={`Copy ${item.name} address`}
                  />
                  <a
                    href={`${PHAROS_ATLANTIC.explorerUrl}/address/${item.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="fc-btn fc-btn-chip"
                  >
                    <span>Explorer</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
