import { parseArgs } from 'node:util';
import {
  formatSponsorPoolSnapshot,
  safeJsonStringify,
} from '../format.js';
import type { CliRuntime } from '../types.js';
import { CliUsageError, emitStdout } from '../validate.js';

export async function runMonitorCommand(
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

  if (parsed.positionals.length > 0) {
    throw new CliUsageError(
      `Unexpected positional argument(s) for monitor: ${parsed.positionals.join(', ')}`,
    );
  }

  const effectiveRpcUrl =
    typeof parsed.values.rpc === 'string' ? parsed.values.rpc : rpcUrl;
  const useJson = Boolean(parsed.values.json) || jsonOutput;

  const rpc = runtime.rpcFactory(effectiveRpcUrl);
  const snapshot = await rpc.getSponsorPoolSnapshot();

  const rendered = useJson
    ? safeJsonStringify(snapshot, runtime.env)
    : formatSponsorPoolSnapshot(snapshot, { color: runtime.color });

  emitStdout(runtime, rendered);
  return 0;
}
