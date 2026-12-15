import {
  bytesToHex,
  concat,
  fromRlp,
  getAddress,
  hexToBytes,
  keccak256,
  pad,
  recoverAddress,
  toRlp,
} from 'viem';
import { privateKeyToAccount, sign } from 'viem/accounts';
import type { Address, Hex, PaymentContext } from './types.js';

export const TX_TYPE_SPONSORED = 0x53;
const TX_TYPE_SPONSORED_HEX: Hex = '0x53';
const PAYER_AUTH_DOMAIN_SEPARATOR: Hex = '0x00';
const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const HEX_BYTES_RE = /^0x(?:[0-9a-fA-F]{2})*$/;
const ADDRESS_HEX_RE = /^0x[0-9a-fA-F]{40}$/;

export interface AccessListEntry {
  address: Address;
  storageKeys: readonly Hex[];
}

export interface SponsoredTransactionInput {
  chainId: bigint | number;
  nonce: bigint | number;
  maxPriorityFeePerGas: bigint | number;
  maxFeePerGas: bigint | number;
  gasLimit: bigint | number;
  to?: Address | null;
  value?: bigint | number;
  data?: Hex;
  accessList?: readonly AccessListEntry[];
  payer?: Address | null;
  payerData?: Hex;
}

export interface SignedSponsoredTransaction {
  raw: Hex;
  hash: Hex;
  sender: Address;
  payer: Address | null;
  payerData: Hex;
}

export interface DecodedSponsoredTransaction {
  type: '0x53';
  hash: Hex;
  chainId: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: Address | null;
  value: bigint;
  data: Hex;
  accessList: Array<{ address: Address; storageKeys: Hex[] }>;
  payer: Address | null;
  payerData: Hex;
  sender: Address;
  upfrontMaxCostWei: bigint;
}

export interface SponsorTxEnvelopeInput {
  ctx: PaymentContext;
  sponsor: Address;
  privateKey: Hex;
}

export interface SponsorTxSigner {
  readonly mode: 'native-0x53-rlp' | 'quickstart-rlp' | 'custom-rpc';
  signSponsoredTx(input: SponsorTxEnvelopeInput): Promise<Hex>;
}

/**
 * Raised when custom serializer mode is explicitly required without a serializer,
 * or retained for backwards compatibility with legacy callers.
 */
export class Missing0x53EnvelopeError extends Error {
  constructor(
    message = [
      'Pharos native 0x53 transaction envelope serializer is not configured.',
      'Supply `create0x53Signer({ customSerializer })` or use the default native 0x53 RLP signer in `packages/sdk/src/signer0x53.ts`.',
    ].join(' '),
  ) {
    super(message);
    this.name = 'Missing0x53EnvelopeError';
  }
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeKeyError(error: unknown, privateKey: string, fallback: string): Error {
  let message = error instanceof Error && error.message ? error.message : fallback;
  const trimmed = privateKey.trim();
  const bare = trimmed.replace(/^0x/i, '');
  for (const token of [trimmed, bare]) {
    if (token.length >= 8) {
      message = message.replace(new RegExp(escapeRegExp(token), 'gi'), '[REDACTED]');
    }
  }
  return new Error(message);
}

function normalizeHexBytes(raw: Hex | undefined, fieldName: string): Hex {
  const candidate = (raw ?? '0x').trim();
  if (!HEX_BYTES_RE.test(candidate)) {
    throw new Error(`Invalid ${fieldName}: expected even-length 0x-prefixed hex bytes.`);
  }
  return candidate.toLowerCase() as Hex;
}

/** Encodes a non-negative integer into canonical minimal RLP hex (`0n -> '0x'`). */
export function rlpUint(value: bigint | number): Hex {
  const n = typeof value === 'number' ? BigInt(value) : value;
  if (n < 0n) {
    throw new RangeError(`Expected non-negative integer for RLP encoding, got ${n}.`);
  }
  if (n === 0n) {
    return '0x';
  }
  const hex = n.toString(16);
  return `0x${hex.length % 2 === 1 ? `0${hex}` : hex}` as Hex;
}

/**
 * Encodes a 32-byte ECDSA `r` or `s` scalar into canonical minimal RLP hex,
 * stripping any leading `0x00` bytes so signatures never fail `TX_DECODE_FAILED`.
 */
export function rlpSignatureScalar(hex32: Hex): Hex {
  if (!HEX_BYTES_RE.test(hex32)) {
    throw new Error('Invalid signature scalar hex.');
  }
  return rlpUint(BigInt(hex32));
}

/** Encodes an optional address for RLP (`null`/`undefined`/empty -> `'0x'`, else lowercase). */
export function rlpAddress(addr?: Address | null | ''): Hex {
  if (!addr || addr === '0x') {
    return '0x';
  }
  return getAddress(addr).toLowerCase() as Hex;
}

/** Encodes an EIP-2930 style access list for RLP serialization. */
export function rlpAccessList(
  accessList: readonly AccessListEntry[] = [],
): Array<[Hex, Hex[]]> {
  return accessList.map(({ address, storageKeys }) => [
    rlpAddress(address),
    storageKeys.map((k) => pad(k, { size: 32 }).toLowerCase() as Hex),
  ]);
}

function buildSenderPreimageList(tx: SponsoredTransactionInput) {
  return [
    rlpUint(tx.chainId),
    rlpUint(tx.nonce),
    rlpUint(tx.maxPriorityFeePerGas),
    rlpUint(tx.maxFeePerGas),
    rlpUint(tx.gasLimit),
    rlpAddress(tx.to),
    rlpUint(tx.value ?? 0n),
    normalizeHexBytes(tx.data, 'data'),
    rlpAccessList(tx.accessList ?? []),
    rlpAddress(tx.payer),
    normalizeHexBytes(tx.payerData, 'payerData'),
  ] as const;
}

/**
 * Computes the 11-field Pharos Type `0x53` sender signing digest:
 * `keccak256(0x53 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value, data, accessList, payer, payerData]))`.
 */
export function senderDigest(tx: SponsoredTransactionInput): Hex {
  const preimageFields = buildSenderPreimageList(tx);
  return keccak256(
    concat([TX_TYPE_SPONSORED_HEX, toRlp([...preimageFields])]),
  );
}

/**
 * Computes the 9-field Pharos Type `0x53` EOA payer authorization digest
 * with `0x00` domain separator.
 */
export function payerAuthDigest(
  tx: SponsoredTransactionInput,
  sender: Address,
): Hex {
  return keccak256(
    concat([
      TX_TYPE_SPONSORED_HEX,
      PAYER_AUTH_DOMAIN_SEPARATOR,
      toRlp([
        rlpUint(tx.chainId),
        rlpAddress(sender),
        rlpUint(tx.nonce),
        rlpUint(tx.maxPriorityFeePerGas),
        rlpUint(tx.maxFeePerGas),
        rlpUint(tx.gasLimit),
        rlpAddress(tx.to),
        rlpUint(tx.value ?? 0n),
        normalizeHexBytes(tx.data, 'data'),
      ]),
    ]),
  );
}

/** Derives the checksummed EVM address for a 32-byte hex private key without leaking secrets on error. */
export function deriveAddressFromPrivateKey(privateKey: Hex): Address {
  if (typeof privateKey !== 'string' || !PRIVATE_KEY_RE.test(privateKey.trim())) {
    throw new Error('Invalid privateKey: expected a 32-byte 0x-prefixed hex key.');
  }
  const normalizedPk = privateKey.trim() as Hex;
  try {
    return getAddress(privateKeyToAccount(normalizedPk).address);
  } catch (error) {
    throw sanitizeKeyError(
      error,
      normalizedPk,
      'Failed to derive account address from privateKey.',
    );
  }
}

/**
 * Signs and encodes a native Pharos Type `0x53` 14-field sponsored transaction envelope
 * using canonical minimal RLP scalar encoding.
 */
export async function signSponsoredTransaction(
  privateKey: Hex,
  tx: SponsoredTransactionInput,
): Promise<SignedSponsoredTransaction> {
  if (typeof privateKey !== 'string' || !PRIVATE_KEY_RE.test(privateKey.trim())) {
    throw new Error('Invalid privateKey: expected a 32-byte 0x-prefixed hex key.');
  }
  const normalizedPk = privateKey.trim() as Hex;

  try {
    const account = privateKeyToAccount(normalizedPk);
    const digest = senderDigest(tx);
    const signature = await sign({ hash: digest, privateKey: normalizedPk });
    const yParity =
      signature.yParity !== undefined
        ? signature.yParity
        : signature.v === 28n
          ? 1
          : 0;

    if (yParity !== 0 && yParity !== 1) {
      throw new Error(`Invalid ECDSA yParity (${yParity}); expected 0 or 1.`);
    }

    const preimageFields = buildSenderPreimageList(tx);
    const rlpBody = toRlp([
      ...preimageFields,
      rlpUint(yParity),
      rlpSignatureScalar(signature.r),
      rlpSignatureScalar(signature.s),
    ]);
    const raw = concat([TX_TYPE_SPONSORED_HEX, rlpBody]);
    const hash = keccak256(raw);
    const payer = tx.payer ? getAddress(tx.payer) : null;
    const payerData = normalizeHexBytes(tx.payerData, 'payerData');

    return {
      raw,
      hash,
      sender: getAddress(account.address),
      payer,
      payerData,
    };
  } catch (error) {
    throw sanitizeKeyError(
      error,
      normalizedPk,
      'Failed to sign Type 0x53 sponsored transaction.',
    );
  }
}

function decodeRlpUint(hex: Hex, fieldName: string): bigint {
  if (hex === '0x') {
    return 0n;
  }
  if (!HEX_BYTES_RE.test(hex)) {
    throw new Error(`Invalid RLP integer bytes for ${fieldName}.`);
  }
  if (hex.startsWith('0x00')) {
    throw new Error(`Non-canonical RLP integer for ${fieldName}: leading zero byte.`);
  }
  return BigInt(hex);
}

function decodeRlpAddress(hex: Hex, fieldName: string): Address | null {
  if (hex === '0x') {
    return null;
  }
  if (!ADDRESS_HEX_RE.test(hex)) {
    throw new Error(`Invalid RLP address for ${fieldName}: expected 20 bytes.`);
  }
  return getAddress(hex);
}

function decodeRlpSignatureScalar(hex: Hex, fieldName: string): Hex {
  if (hex === '0x') {
    throw new Error(`Invalid signature scalar ${fieldName}: cannot be zero.`);
  }
  if (!HEX_BYTES_RE.test(hex)) {
    throw new Error(`Invalid signature scalar bytes for ${fieldName}.`);
  }
  if (hex.startsWith('0x00')) {
    throw new Error(
      `Non-canonical signature scalar ${fieldName}: leading zero byte.`,
    );
  }
  const bytes = hexToBytes(hex);
  if (bytes.length > 32) {
    throw new Error(`Signature scalar ${fieldName} exceeds 32 bytes.`);
  }
  return pad(hex, { size: 32 }).toLowerCase() as Hex;
}

function decodeRlpAccessList(
  rawList: unknown,
): Array<{ address: Address; storageKeys: Hex[] }> {
  if (!Array.isArray(rawList)) {
    throw new Error('Invalid Type 0x53 accessList: expected RLP list.');
  }
  return rawList.map((entry, idx) => {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new Error(`Invalid Type 0x53 accessList[${idx}]: expected [address, keys].`);
    }
    const [rawAddr, rawKeys] = entry;
    if (typeof rawAddr !== 'string' || !ADDRESS_HEX_RE.test(rawAddr)) {
      throw new Error(`Invalid Type 0x53 accessList[${idx}].address.`);
    }
    if (!Array.isArray(rawKeys)) {
      throw new Error(`Invalid Type 0x53 accessList[${idx}].storageKeys.`);
    }
    const storageKeys = rawKeys.map((key, keyIdx) => {
      if (typeof key !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
        throw new Error(
          `Invalid Type 0x53 accessList[${idx}].storageKeys[${keyIdx}]: expected 32-byte key.`,
        );
      }
      return key.toLowerCase() as Hex;
    });
    return {
      address: getAddress(rawAddr),
      storageKeys,
    };
  });
}

/**
 * Decodes and cryptographically verifies a raw Pharos Type `0x53` 14-field
 * sponsored transaction envelope, recovering the sender from its 11-field preimage.
 */
export async function decodeSponsoredTransaction(
  rawHex: Hex,
): Promise<DecodedSponsoredTransaction> {
  if (typeof rawHex !== 'string' || !HEX_BYTES_RE.test(rawHex.trim())) {
    throw new Error('Invalid Type 0x53 transaction: expected even-length hex.');
  }

  const normalizedRaw = rawHex.trim().toLowerCase() as Hex;
  const rawBytes = hexToBytes(normalizedRaw);
  if (rawBytes.length < 2 || rawBytes[0] !== TX_TYPE_SPONSORED) {
    throw new Error(
      'Invalid Type 0x53 transaction: expected 0x53 prefix followed by RLP payload.',
    );
  }

  const rlpPayload = bytesToHex(rawBytes.slice(1));
  const decoded = fromRlp(rlpPayload, 'hex');
  if (!Array.isArray(decoded) || decoded.length !== 14) {
    throw new Error(
      `Invalid Type 0x53 RLP payload: expected 14 fields, got ${
        Array.isArray(decoded) ? decoded.length : typeof decoded
      }.`,
    );
  }

  for (let i = 0; i < 14; i++) {
    if (i === 8) continue;
    if (typeof decoded[i] !== 'string') {
      throw new Error(`Invalid Type 0x53 RLP field #${i}: expected byte string.`);
    }
  }

  const chainId = decodeRlpUint(decoded[0] as Hex, 'chainId');
  const nonce = decodeRlpUint(decoded[1] as Hex, 'nonce');
  const maxPriorityFeePerGas = decodeRlpUint(
    decoded[2] as Hex,
    'maxPriorityFeePerGas',
  );
  const maxFeePerGas = decodeRlpUint(decoded[3] as Hex, 'maxFeePerGas');
  const gasLimit = decodeRlpUint(decoded[4] as Hex, 'gasLimit');
  const to = decodeRlpAddress(decoded[5] as Hex, 'to');
  const value = decodeRlpUint(decoded[6] as Hex, 'value');
  const data = normalizeHexBytes(decoded[7] as Hex, 'data');
  const accessList = decodeRlpAccessList(decoded[8]);
  const payer = decodeRlpAddress(decoded[9] as Hex, 'payer');
  const payerData = normalizeHexBytes(decoded[10] as Hex, 'payerData');

  const yParityBig = decodeRlpUint(decoded[11] as Hex, 'yParity');
  if (yParityBig !== 0n && yParityBig !== 1n) {
    throw new Error(
      `Invalid Type 0x53 yParity (${yParityBig}): expected 0 or 1.`,
    );
  }
  const yParity = Number(yParityBig);
  const r = decodeRlpSignatureScalar(decoded[12] as Hex, 'r');
  const s = decodeRlpSignatureScalar(decoded[13] as Hex, 's');

  const preimage = senderDigest({
    chainId,
    nonce,
    maxPriorityFeePerGas,
    maxFeePerGas,
    gasLimit,
    to,
    value,
    data,
    accessList,
    payer,
    payerData,
  });

  const sender = getAddress(
    await recoverAddress({
      hash: preimage,
      signature: { r, s, yParity },
    }),
  );

  return {
    type: '0x53',
    hash: keccak256(normalizedRaw),
    chainId,
    nonce,
    maxPriorityFeePerGas,
    maxFeePerGas,
    gasLimit,
    to,
    value,
    data,
    accessList,
    payer,
    payerData,
    sender,
    upfrontMaxCostWei: gasLimit * maxFeePerGas + value,
  };
}

/**
 * Creates a Pharos `0x53` sponsored-transaction signer adapter.
 * Defaults to live native `0x53` RLP signing (`native-0x53-rlp` mode) using
 * `signSponsoredTransaction`, or delegates to `config.customSerializer` when provided.
 */
export function create0x53Signer(config?: {
  customSerializer?: (input: SponsorTxEnvelopeInput) => Promise<Hex>;
  requireCustomSerializer?: boolean;
}): SponsorTxSigner {
  const customSerializer = config?.customSerializer;

  if (customSerializer) {
    return {
      mode: 'custom-rpc',
      async signSponsoredTx(input: SponsorTxEnvelopeInput): Promise<Hex> {
        try {
          return await customSerializer(input);
        } catch (error) {
          throw sanitizeKeyError(
            error,
            input.privateKey,
            'Custom 0x53 serializer failed.',
          );
        }
      },
    };
  }

  if (config?.requireCustomSerializer) {
    return {
      mode: 'quickstart-rlp',
      async signSponsoredTx(input: SponsorTxEnvelopeInput): Promise<Hex> {
        void input;
        throw new Missing0x53EnvelopeError();
      },
    };
  }

  return {
    mode: 'native-0x53-rlp',
    async signSponsoredTx(input: SponsorTxEnvelopeInput): Promise<Hex> {
      if (input.ctx.calls.length !== 1) {
        throw new Error(
          `Native Type 0x53 envelope requires exactly 1 call in ctx.calls, got ${input.ctx.calls.length}.`,
        );
      }
      const call = input.ctx.calls[0]!;
      const signed = await signSponsoredTransaction(input.privateKey, {
        chainId: input.ctx.chainId,
        nonce: input.ctx.nonce,
        maxPriorityFeePerGas: input.ctx.maxPriorityFeePerGas,
        maxFeePerGas: input.ctx.maxFeePerGas,
        gasLimit: input.ctx.gasLimit,
        to: call.to,
        value: call.value,
        data: call.data,
        accessList: [],
        payer: input.sponsor,
        payerData: input.ctx.payerData,
      });
      return signed.raw;
    },
  };
}
