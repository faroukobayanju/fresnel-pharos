import { parseArgs } from 'node:util';
import {
  PHAROS_ATLANTIC,
  runPreflight,
  type GuardPolicy,
  type PaymentContext,
} from '@pharos-flightcheck/sdk';
import {
  formatGuardVerdict,
  safeJsonStringify,
} from '../format.js';
import type { CliRuntime } from '../types.js';
import {
  assertAddress,
  assertHexBytes,
  CliUsageError,
  emitStdout,
  parseNonNegativeBigInt,
} from '../validate.js';

const DEFAULT_GAS_LIMIT = 150_000n;
const DEFAULT_MAX_FEE_PER_GAS = 10_000_000_000n;

export async function runPreflightCommand(
  args: string[],
  runtime: CliRuntime,
  rpcUrl?: string,
  jsonOutput = false,
): Promise<number> {
  const parsed = parseArgs({
    args,
    options: {
      sender: { type: 'string' },
      target: { type: 'string' },
      data: { type: 'string' },
      gas: { type: 'string' },
      value: { type: 'string' },
      'payer-data': { type: 'string' },
      sponsor: { type: 'string' },
      nonce: { type: 'string' },
      'max-fee': { type: 'string' },
      'max-priority-fee': { type: 'string' },
      'max-gas-limit': { type: 'string' },
      'allow-non-zero-value': { type: 'boolean', default: false },
      'allow-unverified-payer-data': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      rpc: { type: 'string' },
    },
    strict: true,
    allowPositionals: true,
  });

  if (parsed.positionals.length > 0) {
    throw new CliUsageError(
      `Unexpected positional argument(s) for preflight: ${parsed.positionals.join(', ')}`,
    );
  }

  if (typeof parsed.values.sender !== 'string') {
    throw new CliUsageError('Missing required --sender <address> flag.');
  }
  if (typeof parsed.values.target !== 'string') {
    throw new CliUsageError('Missing required --target <address> flag.');
  }
  if (typeof parsed.values.data !== 'string') {
    throw new CliUsageError('Missing required --data <hex> flag.');
  }

  const sender = assertAddress(parsed.values.sender, '--sender');
  const target = assertAddress(parsed.values.target, '--target');
  const data = assertHexBytes(parsed.values.data, '--data');
  const sponsor =
    typeof parsed.values.sponsor === 'string'
      ? assertAddress(parsed.values.sponsor, '--sponsor')
      : PHAROS_ATLANTIC.contracts.challengeSponsor;
  const payerData =
    typeof parsed.values['payer-data'] === 'string'
      ? assertHexBytes(parsed.values['payer-data'], '--payer-data')
      : '0x';
  const gasLimit =
    typeof parsed.values.gas === 'string'
      ? parseNonNegativeBigInt(parsed.values.gas, '--gas')
      : DEFAULT_GAS_LIMIT;
  const value =
    typeof parsed.values.value === 'string'
      ? parseNonNegativeBigInt(parsed.values.value, '--value')
      : 0n;
  const maxFeePerGas =
    typeof parsed.values['max-fee'] === 'string'
      ? parseNonNegativeBigInt(parsed.values['max-fee'], '--max-fee')
      : DEFAULT_MAX_FEE_PER_GAS;
  const maxPriorityFeePerGas =
    typeof parsed.values['max-priority-fee'] === 'string'
      ? parseNonNegativeBigInt(
          parsed.values['max-priority-fee'],
          '--max-priority-fee',
        )
      : 0n;

  const policy: GuardPolicy = {};
  if (parsed.values['allow-non-zero-value']) {
    policy.allowNonZeroValue = true;
  }
  if (parsed.values['allow-unverified-payer-data']) {
    policy.allowUnverifiedPayerData = true;
  }
  if (typeof parsed.values['max-gas-limit'] === 'string') {
    policy.maxGasLimit = parseNonNegativeBigInt(
      parsed.values['max-gas-limit'],
      '--max-gas-limit',
    );
  } else if (
    sponsor.toLowerCase() ===
    PHAROS_ATLANTIC.contracts.challengeSponsor.toLowerCase()
  ) {
    policy.maxGasLimit = PHAROS_ATLANTIC.challengeMaxGasLimitPerTx;
  }

  const effectiveRpcUrl =
    typeof parsed.values.rpc === 'string' ? parsed.values.rpc : rpcUrl;
  const useJson = Boolean(parsed.values.json) || jsonOutput;

  const rpc = runtime.rpcFactory(effectiveRpcUrl);
  const nonce =
    typeof parsed.values.nonce === 'string'
      ? parseNonNegativeBigInt(parsed.values.nonce, '--nonce')
      : await rpc.getTransactionCount(sender);

  const ctx: PaymentContext = {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    sender,
    nonce,
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
    calls: [{ to: target, value, data }],
    payerData,
  };

  const verdict = await runPreflight(rpc, sponsor, ctx, policy);
  const rendered = useJson
    ? safeJsonStringify(verdict, runtime.env)
    : formatGuardVerdict(verdict, { color: runtime.color });

  emitStdout(runtime, rendered);
  return verdict.safeToBroadcast ? 0 : 2;
}
