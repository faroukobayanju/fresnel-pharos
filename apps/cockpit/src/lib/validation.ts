import type {
  Address,
  GuardPolicy,
  Hex,
  PaymentContext,
  SponsorCall,
} from '@pharos-flightcheck/sdk';

export const MAX_PREFLIGHT_PAYLOAD_BYTES = 64 * 1024;
export const MAX_CALLS_PER_CONTEXT = 8;

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const MAX_UINT64 = (1n << 64n) - 1n;
const MAX_UINT256 = (1n << 256n) - 1n;

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HEX_BYTES_RE = /^0x(?:[0-9a-fA-F]{2})*$/;
const SELECTOR_RE = /^0x[0-9a-fA-F]{8}$/;
const DECIMAL_UINT_RE = /^\d+$/;

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface ValidatedPreflightInput {
  sponsor: Address;
  ctx: PaymentContext;
  policy?: GuardPolicy;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateTxHash(raw: unknown): ValidationResult<Hex> {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error:
        'Invalid transaction hash: expected a 66-character 0x-prefixed hexadecimal string.',
    };
  }
  const trimmed = raw.trim();
  if (!TX_HASH_RE.test(trimmed)) {
    return {
      ok: false,
      error:
        'Invalid transaction hash: expected a 66-character 0x-prefixed hexadecimal string.',
    };
  }
  return { ok: true, value: trimmed as Hex };
}

export function validateAddress(
  raw: unknown,
  fieldName = 'address',
): ValidationResult<Address> {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: `Invalid ${fieldName}: expected a 42-character 0x-prefixed hex address.`,
    };
  }
  const trimmed = raw.trim();
  if (!ADDRESS_RE.test(trimmed)) {
    return {
      ok: false,
      error: `Invalid ${fieldName}: expected a 42-character 0x-prefixed hex address.`,
    };
  }
  return { ok: true, value: trimmed as Address };
}

function validateHexBytes(
  raw: unknown,
  fieldName: string,
): ValidationResult<Hex> {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      error: `Invalid ${fieldName}: expected even-length 0x-prefixed hex bytes.`,
    };
  }
  const trimmed = raw.trim();
  if (!HEX_BYTES_RE.test(trimmed)) {
    return {
      ok: false,
      error: `Invalid ${fieldName}: expected even-length 0x-prefixed hex bytes.`,
    };
  }
  return { ok: true, value: trimmed as Hex };
}

function parseNonNegativeBigInt(
  raw: unknown,
  fieldName: string,
  maxValue?: bigint,
): ValidationResult<bigint> {
  let value: bigint;
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      return {
        ok: false,
        error: `Invalid ${fieldName}: expected a non-negative integer.`,
      };
    }
    value = raw;
  } else if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      return {
        ok: false,
        error: `Invalid ${fieldName}: expected a non-negative safe integer.`,
      };
    }
    value = BigInt(raw);
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!DECIMAL_UINT_RE.test(trimmed)) {
      return {
        ok: false,
        error: `Invalid ${fieldName}: expected a non-negative base-10 integer.`,
      };
    }
    value = BigInt(trimmed);
  } else {
    return {
      ok: false,
      error: `Invalid ${fieldName}: expected a non-negative integer or decimal string.`,
    };
  }

  if (maxValue !== undefined && value > maxValue) {
    return {
      ok: false,
      error: `Invalid ${fieldName}: exceeds maximum allowed value (${maxValue.toString()}).`,
    };
  }

  return { ok: true, value };
}

function validatePolicy(raw: unknown): ValidationResult<GuardPolicy> {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: 'Invalid policy: expected an object.',
    };
  }

  const policy: GuardPolicy = {};

  if (raw.allowNonZeroValue !== undefined) {
    if (typeof raw.allowNonZeroValue !== 'boolean') {
      return {
        ok: false,
        error: 'Invalid policy.allowNonZeroValue: expected a boolean.',
      };
    }
    policy.allowNonZeroValue = raw.allowNonZeroValue;
  }

  if (raw.requireActivatedSender !== undefined) {
    if (typeof raw.requireActivatedSender !== 'boolean') {
      return {
        ok: false,
        error: 'Invalid policy.requireActivatedSender: expected a boolean.',
      };
    }
    policy.requireActivatedSender = raw.requireActivatedSender;
  }

  if (raw.allowUnverifiedPayerData !== undefined) {
    if (typeof raw.allowUnverifiedPayerData !== 'boolean') {
      return {
        ok: false,
        error: 'Invalid policy.allowUnverifiedPayerData: expected a boolean.',
      };
    }
    policy.allowUnverifiedPayerData = raw.allowUnverifiedPayerData;
  }

  if (raw.maxGasLimit !== undefined) {
    const maxGasLimit = parseNonNegativeBigInt(
      raw.maxGasLimit,
      'policy.maxGasLimit',
      MAX_UINT256,
    );
    if (!maxGasLimit.ok) {
      return maxGasLimit;
    }
    policy.maxGasLimit = maxGasLimit.value;
  }

  if (raw.maxGasInflationRatio !== undefined) {
    if (
      typeof raw.maxGasInflationRatio !== 'number' ||
      !Number.isFinite(raw.maxGasInflationRatio) ||
      raw.maxGasInflationRatio <= 0
    ) {
      return {
        ok: false,
        error:
          'Invalid policy.maxGasInflationRatio: expected a finite positive number.',
      };
    }
    policy.maxGasInflationRatio = raw.maxGasInflationRatio;
  }

  if (raw.allowedTargets !== undefined) {
    if (!Array.isArray(raw.allowedTargets)) {
      return {
        ok: false,
        error: 'Invalid policy.allowedTargets: expected an array of addresses.',
      };
    }
    const targets: Address[] = [];
    for (let i = 0; i < raw.allowedTargets.length; i++) {
      const targetRes = validateAddress(
        raw.allowedTargets[i],
        `policy.allowedTargets[${i}]`,
      );
      if (!targetRes.ok) {
        return targetRes;
      }
      targets.push(targetRes.value);
    }
    policy.allowedTargets = targets;
  }

  if (raw.allowedSelectors !== undefined) {
    if (!Array.isArray(raw.allowedSelectors)) {
      return {
        ok: false,
        error:
          'Invalid policy.allowedSelectors: expected an array of 4-byte 0x selectors.',
      };
    }
    const selectors: Hex[] = [];
    for (let i = 0; i < raw.allowedSelectors.length; i++) {
      const candidate = raw.allowedSelectors[i];
      if (typeof candidate !== 'string' || !SELECTOR_RE.test(candidate.trim())) {
        return {
          ok: false,
          error: `Invalid policy.allowedSelectors[${i}]: expected a 10-character 0x-prefixed 4-byte selector.`,
        };
      }
      selectors.push(candidate.trim() as Hex);
    }
    policy.allowedSelectors = selectors;
  }

  return { ok: true, value: policy };
}

const utf8Encoder = new TextEncoder();

function estimateJsonPayloadBytes(
  value: unknown,
  limit: number,
  seen = new Set<object>(),
): number {
  if (value === null || value === undefined) return 4;
  if (typeof value === 'boolean') return value ? 4 : 5;
  if (typeof value === 'number') return String(value).length;
  if (typeof value === 'bigint') return value.toString(10).length + 2;
  if (typeof value === 'string') return utf8Encoder.encode(value).byteLength + 2;
  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new Error('Circular structure in payload');
    }
    seen.add(value);
    let total = 2;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        total += (i > 0 ? 1 : 0) + estimateJsonPayloadBytes(value[i], limit, seen);
        if (total > limit) {
          seen.delete(value);
          return total;
        }
      }
    } else {
      let first = true;
      for (const key of Object.keys(value)) {
        const propValue = Object.getOwnPropertyDescriptor(value, key)?.value;
        total +=
          (first ? 0 : 1) +
          utf8Encoder.encode(key).byteLength +
          3 +
          estimateJsonPayloadBytes(propValue, limit, seen);
        first = false;
        if (total > limit) {
          seen.delete(value);
          return total;
        }
      }
    }
    seen.delete(value);
    return total;
  }
  throw new Error('Unsupported value in payload');
}

export function validatePreflightPayload(
  body: unknown,
): ValidationResult<ValidatedPreflightInput> {
  if (!isPlainObject(body)) {
    return {
      ok: false,
      error: 'Invalid preflight payload: expected a JSON object.',
    };
  }

  let estimatedBytes = 0;
  try {
    estimatedBytes = estimateJsonPayloadBytes(body, MAX_PREFLIGHT_PAYLOAD_BYTES);
  } catch {
    return {
      ok: false,
      error: 'Invalid preflight payload: unable to measure request body.',
    };
  }

  if (estimatedBytes > MAX_PREFLIGHT_PAYLOAD_BYTES) {
    return {
      ok: false,
      error: `Invalid preflight payload: size exceeds ${MAX_PREFLIGHT_PAYLOAD_BYTES} byte limit.`,
    };
  }

  const sponsorRes = validateAddress(body.sponsor, 'sponsor');
  if (!sponsorRes.ok) {
    return sponsorRes;
  }

  if (!isPlainObject(body.ctx)) {
    return {
      ok: false,
      error: 'Invalid ctx: expected an 8-field PaymentContext object.',
    };
  }

  const rawCtx = body.ctx;
  const chainIdRes = parseNonNegativeBigInt(
    rawCtx.chainId,
    'ctx.chainId',
    MAX_UINT256,
  );
  if (!chainIdRes.ok) return chainIdRes;

  const senderRes = validateAddress(rawCtx.sender, 'ctx.sender');
  if (!senderRes.ok) return senderRes;

  const nonceRes = parseNonNegativeBigInt(
    rawCtx.nonce,
    'ctx.nonce',
    MAX_UINT64,
  );
  if (!nonceRes.ok) return nonceRes;

  const gasLimitRes = parseNonNegativeBigInt(
    rawCtx.gasLimit,
    'ctx.gasLimit',
    MAX_UINT64,
  );
  if (!gasLimitRes.ok) return gasLimitRes;

  const maxFeeRes = parseNonNegativeBigInt(
    rawCtx.maxFeePerGas,
    'ctx.maxFeePerGas',
    MAX_UINT256,
  );
  if (!maxFeeRes.ok) return maxFeeRes;

  const maxPriorityRes = parseNonNegativeBigInt(
    rawCtx.maxPriorityFeePerGas,
    'ctx.maxPriorityFeePerGas',
    MAX_UINT256,
  );
  if (!maxPriorityRes.ok) return maxPriorityRes;

  const payerDataRes = validateHexBytes(rawCtx.payerData, 'ctx.payerData');
  if (!payerDataRes.ok) return payerDataRes;

  if (!Array.isArray(rawCtx.calls) || rawCtx.calls.length === 0) {
    return {
      ok: false,
      error: 'Invalid ctx.calls: expected a non-empty array of SponsorCall items.',
    };
  }

  if (rawCtx.calls.length > MAX_CALLS_PER_CONTEXT) {
    return {
      ok: false,
      error: `Invalid ctx.calls: exceeds maximum of ${MAX_CALLS_PER_CONTEXT} calls.`,
    };
  }

  const calls: SponsorCall[] = [];
  for (let i = 0; i < rawCtx.calls.length; i++) {
    const rawCall = rawCtx.calls[i];
    if (!isPlainObject(rawCall)) {
      return {
        ok: false,
        error: `Invalid ctx.calls[${i}]: expected an object with to, value, and data.`,
      };
    }

    const toRes = validateAddress(rawCall.to, `ctx.calls[${i}].to`);
    if (!toRes.ok) return toRes;

    const valueRes = parseNonNegativeBigInt(
      rawCall.value,
      `ctx.calls[${i}].value`,
      MAX_UINT256,
    );
    if (!valueRes.ok) return valueRes;

    const dataRes = validateHexBytes(rawCall.data, `ctx.calls[${i}].data`);
    if (!dataRes.ok) return dataRes;

    calls.push({
      to: toRes.value,
      value: valueRes.value,
      data: dataRes.value,
    });
  }

  let policy: GuardPolicy | undefined;
  if (body.policy !== undefined) {
    const policyRes = validatePolicy(body.policy);
    if (!policyRes.ok) {
      return policyRes;
    }
    policy = policyRes.value;
  }

  return {
    ok: true,
    value: {
      sponsor: sponsorRes.value,
      ctx: {
        chainId: chainIdRes.value,
        sender: senderRes.value,
        nonce: nonceRes.value,
        gasLimit: gasLimitRes.value,
        maxFeePerGas: maxFeeRes.value,
        maxPriorityFeePerGas: maxPriorityRes.value,
        calls,
        payerData: payerDataRes.value,
      },
      ...(policy ? { policy } : {}),
    },
  };
}

export function serializeJsonSafe<T>(value: T): unknown {
  if (typeof value === 'bigint') {
    return value.toString(10);
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeJsonSafe(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined && !FORBIDDEN_JSON_KEYS.has(key)) {
        out[key] = serializeJsonSafe(entry);
      }
    }
    return out;
  }
  return value;
}
