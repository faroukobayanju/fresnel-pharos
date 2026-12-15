#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  FlightCheckRpcClient,
  deriveAddressFromPrivateKey,
  type Address,
  type Hex,
} from '@pharos-flightcheck/sdk';
import { runInspectCommand } from './commands/inspect.js';
import { runMonitorCommand } from './commands/monitor.js';
import { runPreflightCommand } from './commands/preflight.js';
import { runVerifyCommand } from './commands/verify.js';
import { redactEnvSecrets } from './format.js';
import type { CliDeps, CliRuntime } from './types.js';
import { CliUsageError, emitStdout } from './validate.js';

export type { CliDeps, CliRuntime, VerifySummary } from './types.js';
export {
  assertNoEnvSecrets,
  collectSecretValues,
  formatAttributionReport,
  formatGuardVerdict,
  formatSponsorPoolSnapshot,
  formatVerifySummary,
  formatWeiToPhrs,
  formatWeiToPros,
  redactEnvSecrets,
  safeJsonStringify,
} from './format.js';

const HELP_TEXT = [
  'pharos-flightcheck — Pharos Type 0x53 Preflight Guard, Fee-Attribution X-Ray & Proof CLI',
  '',
  'Usage:',
  '  pharos-flightcheck <command> [options]',
  '',
  'Commands:',
  '  monitor                                 Live ChallengeSponsor (PROS vault lock), SponsorRegistry, TargetedSponsor & FaucetSponsor telemetry',
  '  inspect <txHash>                        Wei-level Fee-Attribution X-Ray for any Atlantic tx hash',
  '  preflight --sender <addr> --target <addr> --data <hex> [options]',
  '                                          Pre-broadcast 0x53 guard verdict (exit 0=ALLOW/WARN, 2=BLOCK)',
  '  verify [--dry-run | --broadcast] [--out <file>]',
  '                                          Run Boundary A/B + Control (+ Bonus C) and generate SUBMISSION_PROOF.md',
  '',
  'Global Options:',
  '  --rpc <url>                             Override RPC URL (default: PHAROS_RPC_URL or Atlantic public RPC)',
  '  --json                                  Emit machine-readable JSON (bigint values serialized as strings)',
  '  -h, --help                              Show help and exit',
  '',
  'Exit Codes:',
  '  0  Success / Preflight ALLOW or WARN',
  '  1  Usage, runtime, RPC, or secret-leak error',
  '  2  Preflight BLOCK (unsafe to broadcast)',
].join('\n');

async function defaultDeriveAddress(privateKey: Hex): Promise<Address> {
  return deriveAddressFromPrivateKey(privateKey);
}

async function defaultBroadcastTx(
  signedRawTx: Hex,
  rpc: FlightCheckRpcClient,
): Promise<Hex> {
  return rpc.request<Hex>('eth_sendRawTransaction', [signedRawTx]);
}

async function defaultWaitForReceipt(
  rpc: FlightCheckRpcClient,
  txHash: Hex,
): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const receipt = await rpc.getTransactionReceipt(txHash);
    if (receipt) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for transaction receipt: ${txHash}`);
}

function resolveRuntime(deps: CliDeps): CliRuntime {
  const env = deps.env ?? process.env;
  const defaultColor = Boolean(process.stdout?.isTTY) && !env.NO_COLOR;
  return {
    stdout: deps.stdout ?? ((chunk) => process.stdout.write(chunk)),
    stderr: deps.stderr ?? ((chunk) => process.stderr.write(chunk)),
    env,
    cwd: deps.cwd ?? process.cwd(),
    color: deps.color ?? defaultColor,
    rpcFactory: deps.rpcFactory ?? ((rpcUrl) => new FlightCheckRpcClient({ rpcUrl })),
    readFile: deps.readFile ?? ((filePath) => fs.readFile(filePath, 'utf8')),
    writeFile:
      deps.writeFile ??
      ((filePath, content) => fs.writeFile(filePath, content, 'utf8')),
    mkdir: deps.mkdir ?? ((dirPath, options) => fs.mkdir(dirPath, options)),
    deriveAddress: deps.deriveAddress ?? defaultDeriveAddress,
    signer: deps.signer,
    broadcastTx: deps.broadcastTx ?? defaultBroadcastTx,
    waitForReceipt: deps.waitForReceipt ?? defaultWaitForReceipt,
    now: deps.now ?? (() => new Date()),
  };
}

function extractGlobalFlags(argv: string[]): {
  help: boolean;
  json: boolean;
  rpcUrl?: string;
  subcommand?: string;
  restArgs: string[];
} {
  const pre = parseArgs({
    args: argv,
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      json: { type: 'boolean', default: false },
      rpc: { type: 'string' },
    },
    strict: false,
    allowPositionals: true,
  });

  const subcommand = pre.positionals[0];
  const restArgs: string[] = [];
  let subcommandConsumed = false;

  for (const token of argv) {
    if (!subcommandConsumed && token === subcommand) {
      subcommandConsumed = true;
      continue;
    }
    if (token === '-h' || token === '--help') {
      continue;
    }
    restArgs.push(token);
  }

  return {
    help: Boolean(pre.values.help),
    json: Boolean(pre.values.json),
    rpcUrl: typeof pre.values.rpc === 'string' ? pre.values.rpc : undefined,
    subcommand,
    restArgs,
  };
}

export async function main(
  argv: string[],
  deps: CliDeps = {},
): Promise<number> {
  const runtime = resolveRuntime(deps);

  try {
    const { help, json, rpcUrl, subcommand, restArgs } = extractGlobalFlags(argv);

    if (help) {
      emitStdout(runtime, HELP_TEXT);
      return 0;
    }

    if (!subcommand) {
      runtime.stderr(`Error: Missing subcommand.\n\n${HELP_TEXT}\n`);
      return 1;
    }

    switch (subcommand) {
      case 'monitor':
        return await runMonitorCommand(restArgs, runtime, rpcUrl, json);
      case 'inspect':
        return await runInspectCommand(restArgs, runtime, rpcUrl, json);
      case 'preflight':
        return await runPreflightCommand(restArgs, runtime, rpcUrl, json);
      case 'verify':
        return await runVerifyCommand(restArgs, runtime, rpcUrl, json);
      default:
        runtime.stderr(
          `Error: Unknown subcommand "${subcommand}".\n\n${HELP_TEXT}\n`,
        );
        return 1;
    }
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeMessage = redactEnvSecrets(rawMessage, runtime.env);
    if (error instanceof CliUsageError) {
      runtime.stderr(`Error: ${safeMessage}\n\n${HELP_TEXT}\n`);
    } else {
      runtime.stderr(`Error: ${safeMessage}\n`);
    }
    return 1;
  }
}

const isDirectEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectEntry) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Error: ${redactEnvSecrets(msg, process.env)}\n`);
      process.exitCode = 1;
    });
}
