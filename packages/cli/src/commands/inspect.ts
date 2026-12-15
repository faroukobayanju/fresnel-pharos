import { parseArgs } from 'node:util';
import {
  PHAROS_ATLANTIC,
  analyzeFeeAttribution,
} from '@pharos-flightcheck/sdk';
import {
  formatAttributionReport,
  safeJsonStringify,
} from '../format.js';
import type { CliRuntime } from '../types.js';
import { assertTxHash, CliUsageError, emitStdout } from '../validate.js';

export async function runInspectCommand(
  args: string[],
  runtime: CliRuntime,
  rpcUrl?: string,
  jsonOutput = false,
): Promise<number> {
  const parsed = parseArgs({
    args,
    options: {
      json: { type: 'boolean', default: false },
      rpc: { type: 'string' },
    },
    strict: true,
    allowPositionals: true,
  });

  if (parsed.positionals.length === 0) {
    throw new CliUsageError(
      'Missing required <txHash> argument. Usage: pharos-flightcheck inspect <txHash>',
    );
  }
  if (parsed.positionals.length > 1) {
    throw new CliUsageError(
      `Unexpected extra positional arguments for inspect: ${parsed.positionals.slice(1).join(', ')}`,
    );
  }

  const txHash = assertTxHash(parsed.positionals[0]);
  const effectiveRpcUrl =
    typeof parsed.values.rpc === 'string' ? parsed.values.rpc : rpcUrl;
  const useJson = Boolean(parsed.values.json) || jsonOutput;

  const rpc = runtime.rpcFactory(effectiveRpcUrl);
  const report = await analyzeFeeAttribution(rpc, txHash, {
    knownSponsors: [
      PHAROS_ATLANTIC.contracts.challengeSponsor,
      PHAROS_ATLANTIC.contracts.sponsorRegistry,
      PHAROS_ATLANTIC.contracts.faucetSponsor,
      PHAROS_ATLANTIC.contracts.targetedSponsor,
    ],
  });

  const rendered = useJson
    ? safeJsonStringify(report, runtime.env)
    : formatAttributionReport(report, { color: runtime.color });

  emitStdout(runtime, rendered);
  return 0;
}
