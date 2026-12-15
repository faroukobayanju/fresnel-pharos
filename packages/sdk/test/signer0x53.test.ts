import { describe, expect, it } from 'vitest';
import { concat, fromRlp, getAddress, keccak256, pad, toRlp } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { PHAROS_ATLANTIC, encodeReferenceAppRun } from '../src/index.js';
import {
  Missing0x53EnvelopeError,
  TX_TYPE_SPONSORED,
  create0x53Signer,
  decodeSponsoredTransaction,
  payerAuthDigest,
  rlpAccessList,
  rlpAddress,
  rlpSignatureScalar,
  rlpUint,
  senderDigest,
  signSponsoredTransaction,
} from '../src/signer0x53.js';
import type { Address, Hex, PaymentContext } from '../src/types.js';

const TEST_PRIVATE_KEY: Hex =
  '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_ACCOUNT = privateKeyToAccount(TEST_PRIVATE_KEY);
const CHALLENGE_SPONSOR = PHAROS_ATLANTIC.contracts.challengeSponsor;
const REFERENCE_APP = PHAROS_ATLANTIC.contracts.referenceApp;

describe('Native Pharos Type 0x53 RLP envelope & signer', () => {
  it('encodes canonical minimal RLP primitives (0n -> 0x, strips leading zero bytes on scalars)', () => {
    expect(TX_TYPE_SPONSORED).toBe(0x53);
    expect(rlpUint(0n)).toBe('0x');
    expect(rlpUint(0)).toBe('0x');
    expect(rlpUint(1n)).toBe('0x01');
    expect(rlpUint(15n)).toBe('0x0f');
    expect(rlpUint(16n)).toBe('0x10');
    expect(rlpUint(256n)).toBe('0x0100');
    expect(() => rlpUint(-1n)).toThrow(RangeError);

    const leadingZeroScalar =
      '0x0000112233445566778899aabbccddeeff00112233445566778899aabbccddeeff' as Hex;
    expect(rlpSignatureScalar(leadingZeroScalar)).toBe(
      '0x112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
    );
    expect(rlpSignatureScalar(`0x${'00'.repeat(32)}` as Hex)).toBe('0x');

    expect(rlpAddress(null)).toBe('0x');
    expect(rlpAddress(undefined)).toBe('0x');
    expect(rlpAddress('')).toBe('0x');
    expect(rlpAddress('0x')).toBe('0x');
    expect(rlpAddress(CHALLENGE_SPONSOR)).toBe(CHALLENGE_SPONSOR.toLowerCase());

    expect(
      rlpAccessList([
        {
          address: REFERENCE_APP,
          storageKeys: ['0x01' as Hex],
        },
      ]),
    ).toEqual([
      [
        REFERENCE_APP.toLowerCase(),
        [`0x${'0'.repeat(62)}01`],
      ],
    ]);
  });

  it('computes distinct 11-field senderDigest and 9-field 0x00-domain payerAuthDigest', () => {
    const tx = {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: 7n,
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 10_000_000_000n,
      gasLimit: 150_000n,
      to: REFERENCE_APP,
      value: 0n,
      data: encodeReferenceAppRun(1n),
      accessList: [],
      payer: CHALLENGE_SPONSOR,
      payerData: '0x' as Hex,
    };

    const sDigest = senderDigest(tx);
    const pDigest = payerAuthDigest(tx, TEST_ACCOUNT.address);

    expect(sDigest).toMatch(/^0x[0-9a-f]{64}$/);
    expect(pDigest).toMatch(/^0x[0-9a-f]{64}$/);
    expect(sDigest).not.toBe(pDigest);

    const expectedPayerDigest = keccak256(
      concat([
        '0x53',
        '0x00',
        toRlp([
          rlpUint(tx.chainId),
          rlpAddress(TEST_ACCOUNT.address),
          rlpUint(tx.nonce),
          rlpUint(tx.maxPriorityFeePerGas),
          rlpUint(tx.maxFeePerGas),
          rlpUint(tx.gasLimit),
          rlpAddress(tx.to),
          rlpUint(tx.value),
          tx.data,
        ]),
      ]),
    );
    expect(pDigest).toBe(expectedPayerDigest);
  });

  it('round-trips 256 consecutive nonces with zero leading-zero scalar bugs and exact sender recovery', async () => {
    let sawLeadingZeroScalar = false;
    let sawYParityZero = false;
    let sawYParityOne = false;

    for (let i = 0; i < 256; i++) {
      const nonce = BigInt(i);
      const signed = await signSponsoredTransaction(TEST_PRIVATE_KEY, {
        chainId: BigInt(PHAROS_ATLANTIC.chainId),
        nonce,
        maxPriorityFeePerGas: 0n,
        maxFeePerGas: 1_000_000_000n,
        gasLimit: 150_000n,
        to: REFERENCE_APP,
        value: 0n,
        data: encodeReferenceAppRun(nonce + 1n),
        accessList: [],
        payer: CHALLENGE_SPONSOR,
        payerData: '0x',
      });

      expect(signed.raw.startsWith('0x53')).toBe(true);
      expect(signed.hash).toBe(keccak256(signed.raw));
      expect(getAddress(signed.sender)).toBe(getAddress(TEST_ACCOUNT.address));
      expect(signed.payer).toBe(getAddress(CHALLENGE_SPONSOR));
      expect(signed.payerData).toBe('0x');

      const rlpFields = fromRlp(`0x${signed.raw.slice(4)}` as Hex, 'hex') as Hex[];
      expect(rlpFields).toHaveLength(14);
      // Canonical minimal RLP scalars never start with '0x00'
      expect(rlpFields[12]?.startsWith('0x00')).toBe(false);
      expect(rlpFields[13]?.startsWith('0x00')).toBe(false);
      if (rlpFields[12]!.length < 66 || rlpFields[13]!.length < 66) {
        sawLeadingZeroScalar = true;
      }
      if (rlpFields[11] === '0x') {
        sawYParityZero = true;
      } else if (rlpFields[11] === '0x01') {
        sawYParityOne = true;
      } else {
        throw new Error(`Unexpected yParity RLP value: ${rlpFields[11]}`);
      }

      const decoded = await decodeSponsoredTransaction(signed.raw);
      expect(decoded.type).toBe('0x53');
      expect(decoded.hash).toBe(signed.hash);
      expect(decoded.chainId).toBe(BigInt(PHAROS_ATLANTIC.chainId));
      expect(decoded.nonce).toBe(nonce);
      expect(decoded.maxPriorityFeePerGas).toBe(0n);
      expect(decoded.maxFeePerGas).toBe(1_000_000_000n);
      expect(decoded.gasLimit).toBe(150_000n);
      expect(decoded.to).toBe(getAddress(REFERENCE_APP));
      expect(decoded.value).toBe(0n);
      expect(decoded.data).toBe(encodeReferenceAppRun(nonce + 1n));
      expect(decoded.accessList).toEqual([]);
      expect(decoded.payer).toBe(getAddress(CHALLENGE_SPONSOR));
      expect(decoded.payerData).toBe('0x');
      expect(decoded.sender).toBe(getAddress(TEST_ACCOUNT.address));
      expect(decoded.upfrontMaxCostWei).toBe(150_000n * 1_000_000_000n);
    }

    expect(sawLeadingZeroScalar).toBe(true);
    expect(sawYParityZero).toBe(true);
    expect(sawYParityOne).toBe(true);
  });

  it('round-trips accessList, null payer, and non-empty payerData cleanly', async () => {
    const slotKey = pad('0xdeadbeef', { size: 32 });
    const signed = await signSponsoredTransaction(TEST_PRIVATE_KEY, {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: 42n,
      maxPriorityFeePerGas: 123n,
      maxFeePerGas: 2_000_000_000n,
      gasLimit: 250_000n,
      to: REFERENCE_APP,
      value: 100n,
      data: '0xa444f5e9',
      accessList: [{ address: REFERENCE_APP, storageKeys: [slotKey] }],
      payer: null,
      payerData: '0x1234abcd',
    });

    const decoded = await decodeSponsoredTransaction(signed.raw);
    expect(decoded.payer).toBeNull();
    expect(decoded.payerData).toBe('0x1234abcd');
    expect(decoded.value).toBe(100n);
    expect(decoded.accessList).toEqual([
      {
        address: getAddress(REFERENCE_APP),
        storageKeys: [slotKey.toLowerCase()],
      },
    ]);
    expect(decoded.sender).toBe(getAddress(TEST_ACCOUNT.address));
    expect(decoded.upfrontMaxCostWei).toBe(250_000n * 2_000_000_000n + 100n);
  });

  it('rejects non-0x53 prefixes, invalid field counts, yParity=27, and non-canonical leading-zero scalars', async () => {
    await expect(decodeSponsoredTransaction('0x02f80101')).rejects.toThrow(/0x53/i);
    await expect(
      decodeSponsoredTransaction(concat(['0x53', toRlp(['0x01', '0x02'])])),
    ).rejects.toThrow(/14 fields/i);

    const valid = await signSponsoredTransaction(TEST_PRIVATE_KEY, {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      nonce: 1n,
      maxPriorityFeePerGas: 0n,
      maxFeePerGas: 1_000_000_000n,
      gasLimit: 150_000n,
      to: REFERENCE_APP,
      value: 0n,
      data: encodeReferenceAppRun(1n),
      payer: CHALLENGE_SPONSOR,
      payerData: '0x',
    });
    const fields = fromRlp(`0x${valid.raw.slice(4)}` as Hex, 'hex') as Hex[];

    const badParity = [...fields];
    badParity[11] = '0x1b'; // 27 — forbidden legacy v value
    await expect(
      decodeSponsoredTransaction(concat(['0x53', toRlp(badParity)])),
    ).rejects.toThrow(/yParity/i);

    const nonCanonicalR = [...fields];
    nonCanonicalR[12] = `0x00${fields[12]!.slice(2)}` as Hex;
    await expect(
      decodeSponsoredTransaction(concat(['0x53', toRlp(nonCanonicalR)])),
    ).rejects.toThrow(/Non-canonical/i);
  });

  it('create0x53Signer defaults to native-0x53-rlp mode and never leaks privateKey in errors', async () => {
    const signer = create0x53Signer();
    expect(signer.mode).toBe('native-0x53-rlp');

    const ctx: PaymentContext = {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: TEST_ACCOUNT.address as Address,
      nonce: 5n,
      gasLimit: 150_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [{ to: REFERENCE_APP, value: 0n, data: encodeReferenceAppRun(1n) }],
      payerData: '0x',
    };

    const raw = await signer.signSponsoredTx({
      ctx,
      sponsor: CHALLENGE_SPONSOR,
      privateKey: TEST_PRIVATE_KEY,
    });
    const decoded = await decodeSponsoredTransaction(raw);
    expect(decoded.sender).toBe(getAddress(TEST_ACCOUNT.address));
    expect(decoded.payer).toBe(getAddress(CHALLENGE_SPONSOR));
    expect(decoded.data).toBe(encodeReferenceAppRun(1n));

    const badPk = '0xnot-a-valid-secret-1234567890abcdef' as Hex;
    let caught: unknown;
    try {
      await signer.signSponsoredTx({
        ctx,
        sponsor: CHALLENGE_SPONSOR,
        privateKey: badPk,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain('1234567890abcdef');

    const strictLegacy = create0x53Signer({ requireCustomSerializer: true });
    expect(strictLegacy.mode).toBe('quickstart-rlp');
    await expect(
      strictLegacy.signSponsoredTx({
        ctx,
        sponsor: CHALLENGE_SPONSOR,
        privateKey: TEST_PRIVATE_KEY,
      }),
    ).rejects.toBeInstanceOf(Missing0x53EnvelopeError);
  });
});
