import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, getAddress, padHex } from 'viem';
import {
  CHALLENGE_DECISION_LABELS,
  CHALLENGE_SPONSOR_ABI,
  REFERENCE_APP_ABI,
  SPONSOR_REGISTRY_ABI,
  WILL_PAY_ABI,
  decodeChallengeDecision,
  decodeQuotaReservedLog,
  decodeTargetedSponsorLog,
  decodeWillPayCall,
  encodeCheckPaymentCall,
  encodeReferenceAppRun,
  encodeWillPayCall,
} from '../src/abi.js';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import type { PaymentContext } from '../src/types.js';

describe('Pharos willPay ABI parity and TargetedSponsor log decoding', () => {
  const sampleCtx: PaymentContext = {
    chainId: 688689n,
    sender: '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7',
    nonce: 1n,
    gasLimit: 150000n,
    maxFeePerGas: 10000000000n,
    maxPriorityFeePerGas: 0n,
    calls: [
      {
        to: '0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64',
        value: 0n,
        data: '0xa0712d680000000000000000000000000000000000000000000000000000000000000005',
      },
    ],
    payerData: '0x',
  };

  it('encodes willPay(PaymentContext) with the exact Atlantic selector 0x1e0cf379', () => {
    expect(WILL_PAY_ABI).toHaveLength(1);
    const encoded = encodeWillPayCall(sampleCtx);
    expect(encoded.slice(0, 10)).toBe(PHAROS_ATLANTIC.willPaySelector);
    expect(encoded.slice(0, 10)).toBe('0x1e0cf379');
    expect(encoded).toBe(
      '0x1e0cf379000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000a823100000000000000000000000018cc29f64a14fa0f04fe29c626259eb57317b6c7000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000249f000000000000000000000000000000000000000000000000000000002540be400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000003f7169745ef846c633aa8bd6b90c79f7d2ddcc64000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000024a0712d680000000000000000000000000000000000000000000000000000000000000005000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
    );
  });

  it('round-trips the 8-field PaymentContext from Atlantic tx 0x9c0a32a1...1b93 identically', () => {
    const encoded = encodeWillPayCall(sampleCtx);
    const decoded = decodeWillPayCall(encoded);

    expect(decoded.chainId).toBe(sampleCtx.chainId);
    expect(getAddress(decoded.sender)).toBe(getAddress(sampleCtx.sender));
    expect(decoded.nonce).toBe(sampleCtx.nonce);
    expect(decoded.gasLimit).toBe(sampleCtx.gasLimit);
    expect(decoded.maxFeePerGas).toBe(sampleCtx.maxFeePerGas);
    expect(decoded.maxPriorityFeePerGas).toBe(sampleCtx.maxPriorityFeePerGas);
    expect(decoded.calls).toHaveLength(1);
    expect(getAddress(decoded.calls[0].to)).toBe(getAddress(sampleCtx.calls[0].to));
    expect(decoded.calls[0].value).toBe(sampleCtx.calls[0].value);
    expect(decoded.calls[0].data).toBe(sampleCtx.calls[0].data);
    expect(decoded.payerData).toBe(sampleCtx.payerData);
  });

  it('decodes TargetedSponsor settlement log and returns null for unrelated logs', () => {
    const sender = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
    const target = '0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64';
    const data = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [1n, 147884n],
    );

    const decoded = decodeTargetedSponsorLog({
      address: PHAROS_ATLANTIC.contracts.targetedSponsor,
      topics: [
        PHAROS_ATLANTIC.targetedSponsorLogTopic0,
        padHex(sender, { size: 32 }),
        padHex(target, { size: 32 }),
      ],
      data,
    });

    expect(decoded).not.toBeNull();
    expect(getAddress(decoded!.sponsor)).toBe(
      getAddress(PHAROS_ATLANTIC.contracts.targetedSponsor),
    );
    expect(getAddress(decoded!.sender)).toBe(getAddress(sender));
    expect(getAddress(decoded!.target)).toBe(getAddress(target));
    expect(decoded!.feeOrFlag).toBe(1n);
    expect(decoded!.gasLimit).toBe(147884n);

    const unrelated = decodeTargetedSponsorLog({
      address: PHAROS_ATLANTIC.contracts.defaultReferenceApp,
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        padHex(sender, { size: 32 }),
        padHex(target, { size: 32 }),
      ],
      data: '0x0000000000000000000000000000000000000000000000000000000000000001',
    });

    expect(unrelated).toBeNull();
  });

  it('encodes ReferenceApp.run(uint256), ChallengeSponsor.checkPayment, and decodes QuotaReserved & Decision', () => {
    expect(PHAROS_ATLANTIC.gasSymbol).toBe('PROS');
    expect(PHAROS_ATLANTIC.referenceAppRunSelector).toBe('0xa444f5e9');
    expect(PHAROS_ATLANTIC.challengeMaxGasLimitPerTx).toBe(300_000n);
    expect(CHALLENGE_DECISION_LABELS).toEqual([
      'Approved',
      'Paused',
      'WrongChain',
      'SenderMismatch',
      'NotSingleCall',
      'WrongTarget',
      'NonZeroValue',
      'WrongSelector',
      'GasLimitTooHigh',
      'InsufficientBudget',
    ]);
    expect(CHALLENGE_SPONSOR_ABI.length).toBeGreaterThanOrEqual(7);
    expect(SPONSOR_REGISTRY_ABI).toHaveLength(4);
    expect(REFERENCE_APP_ABI).toHaveLength(3);

    const run1 = encodeReferenceAppRun(1n);
    expect(run1).toBe(
      '0xa444f5e90000000000000000000000000000000000000000000000000000000000000001',
    );
    expect(encodeReferenceAppRun(0n)).toBe(
      '0xa444f5e90000000000000000000000000000000000000000000000000000000000000000',
    );

    const checkCall = encodeCheckPaymentCall(sampleCtx);
    expect(checkCall).toMatch(/^0x[0-9a-f]{8}/);

    const decisionBytes = encodeAbiParameters(
      [{ type: 'uint8' }, { type: 'uint256' }],
      [7, 410_000_000_000_000_000_000n],
    );
    expect(decodeChallengeDecision(decisionBytes)).toEqual({
      decisionCode: 7,
      decision: 'WrongSelector',
      remainingWei: 410_000_000_000_000_000_000n,
    });
    expect(decodeChallengeDecision('0x0000000000000000000000000000000000000000000000000000000000000001')).toBeNull();

    const sender = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
    const quotaLog = decodeQuotaReservedLog({
      address: PHAROS_ATLANTIC.contracts.challengeSponsor,
      topics: [
        PHAROS_ATLANTIC.quotaReservedLogTopic0,
        padHex(sender, { size: 32 }),
        padHex('0x09', { size: 32 }),
      ],
      data: encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }],
        [150_000_000_000_000n, 409_999_850_000_000_000_000n],
      ),
    });
    expect(quotaLog).not.toBeNull();
    expect(getAddress(quotaLog!.sponsor)).toBe(
      getAddress(PHAROS_ATLANTIC.contracts.challengeSponsor),
    );
    expect(getAddress(quotaLog!.sender)).toBe(getAddress(sender));
    expect(quotaLog!.nonce).toBe(9n);
    expect(quotaLog!.reservedWei).toBe(150_000_000_000_000n);
    expect(quotaLog!.remainingWei).toBe(409_999_850_000_000_000_000n);
  });
});
