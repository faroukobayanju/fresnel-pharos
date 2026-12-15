import { runPreflight } from './preflight.js';
import type { FlightCheckRpcClient } from './rpc.js';
import type { Address, GuardPolicy, GuardVerdict, PaymentContext } from './types.js';

export class SponsorGuardBlockedError extends Error {
  readonly verdict: GuardVerdict;

  constructor(verdict: GuardVerdict, message?: string) {
    super(
      message ??
        `Sponsored transaction blocked by FlightCheck preflight guard (${verdict.estimatedQuotaRisk}): ${verdict.summary}`,
    );
    this.name = 'SponsorGuardBlockedError';
    this.verdict = verdict;
  }
}

export interface SponsorBroadcastClient {
  sendSponsoredTransaction(
    ctx: PaymentContext,
    ...args: any[]
  ): Promise<unknown>;
}

export interface SponsorGuardOptions {
  rpc: FlightCheckRpcClient;
  sponsor: Address;
  policy?: GuardPolicy;
  mode?: 'enforce' | 'bypass';
  onVerdict?: (v: GuardVerdict) => void;
}

export type GuardedSponsorClient<TClient extends SponsorBroadcastClient> = TClient & {
  readonly guardMode: 'enforce' | 'bypass';
  getLastVerdict(): GuardVerdict | null;
};

/**
 * Wraps any Pharos sponsor broadcast client with pre-broadcast `0x53` preflight checks.
 * In `'enforce'` mode (default), blocked verdicts throw `SponsorGuardBlockedError` with
 * zero RPC broadcast calls; in `'bypass'` mode, preflight runs and reports via `onVerdict`
 * while still forwarding the transaction for controlled comparison theatre.
 */
export function withSponsorGuard<TClient extends SponsorBroadcastClient>(
  client: TClient,
  options: SponsorGuardOptions,
): GuardedSponsorClient<TClient> {
  const mode = options.mode ?? 'enforce';
  let lastVerdict: GuardVerdict | null = null;

  return new Proxy(client, {
    get(target, prop) {
      if (prop === 'sendSponsoredTransaction') {
        return async (ctx: PaymentContext, ...rest: unknown[]) => {
          const verdict = await runPreflight(
            options.rpc,
            options.sponsor,
            ctx,
            options.policy,
          );
          lastVerdict = verdict;
          options.onVerdict?.(verdict);

          if (mode === 'enforce' && !verdict.safeToBroadcast) {
            throw new SponsorGuardBlockedError(verdict);
          }

          return target.sendSponsoredTransaction(ctx, ...rest);
        };
      }

      if (prop === 'getLastVerdict') {
        return () => lastVerdict;
      }

      if (prop === 'guardMode') {
        return mode;
      }

      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as GuardedSponsorClient<TClient>;
}
