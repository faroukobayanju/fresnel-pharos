import type { Address, Hex } from '@pharos-flightcheck/sdk';
import { assertNoEnvSecrets } from './format.js';
import type { CliRuntime } from './types.js';

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const HEX_BYTES_RE = /^0x(?:[0-9a-fA-F]{2})*$/;

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

export function assertAddress(value: unknown, flagName: string): Address {
  if (typeof value !== 'string' || !ADDRESS_RE.test(value.trim())) {
    throw new CliUsageError(
      `Invalid ${flagName}: expected a 20-byte 0x-prefixed hex address.`,
    );
  }
  return value.trim() as Address;
}

export function assertTxHash(value: unknown): Hex {
  if (typeof value !== 'string' || !TX_HASH_RE.test(value.trim())) {
    throw new CliUsageError(
      'Invalid txHash: expected a 32-byte 0x-prefixed transaction hash (66 chars).',
    );
  }
  return value.trim() as Hex;
}

export function assertHexBytes(value: unknown, flagName: string): Hex {
  if (typeof value !== 'string' || !HEX_BYTES_RE.test(value.trim())) {
    throw new CliUsageError(
      `Invalid ${flagName}: expected even-length 0x-prefixed hex bytes.`,
    );
  }
  return value.trim() as Hex;
}

export function parseNonNegativeBigInt(value: unknown, flagName: string): bigint {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) {
    throw new CliUsageError(
      `Invalid ${flagName}: expected a non-negative base-10 integer.`,
    );
  }
  return BigInt(value.trim());
}

/**
 * Validates against secret leaks before writing any text to stdout.
 */
export function emitStdout(runtime: CliRuntime, content: string): void {
  const output = content.endsWith('\n') ? content : `${content}\n`;
  assertNoEnvSecrets(output, runtime.env);
  runtime.stdout(output);
}
