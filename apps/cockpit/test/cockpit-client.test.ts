import { describe, expect, it } from 'vitest';
import {
  PHAROS_ATLANTIC,
  generateSubmissionProofMarkdown,
  type SubmissionProofBundle,
} from '@pharos-flightcheck/sdk';
import {
  ATTACK_PRESETS,
  DEFAULT_POLICY_DRAFT,
  DEFAULT_REFERENCE_SENDER,
  VERIFIED_ATLANTIC_SAMPLES,
} from '@/data/verifiedRun';
import {
  buildHonestCockpitBundle,
  buildPreflightRequestPayload,
  contextToEditableDraft,
  formatGroupedInteger,
  formatSignedWei,
  formatWeiToPhrsDisplay,
  formatWeiToProsDisplay,
  parseImportedProofBundle,
  tryEncodeWillPayFromDraft,
  validatePolicyDraft,
} from '@/lib/cockpitClient';
import { validatePreflightPayload } from '@/lib/validation';

describe('Cockpit client telemetry helpers', () => {
  it('formats wei balances, grouped integers, and signed deltas accurately', () => {
    expect(formatGroupedInteger('97262000000000')).toBe('97,262,000,000,000');
    expect(formatWeiToProsDisplay('0')).toBe('0 PROS');
    expect(formatWeiToProsDisplay('410000000000000000000', 4)).toBe('410 PROS');
    expect(formatWeiToProsDisplay('97262000000000', 6)).toBe('0.000097 PROS');
    expect(formatWeiToProsDisplay('1', 6)).toBe('<0.000001 PROS');
    expect(formatWeiToPhrsDisplay('1000000000000000000', 4)).toBe('1 PROS');
    expect(formatSignedWei('0')).toBe('0 wei');
    expect(formatSignedWei('-97262000000000')).toBe('-97,262,000,000,000 wei');
    expect(formatSignedWei(null)).toBe('null (unmeasured)');
  });

  it('round-trips all 5 ATTACK_PRESETS through editable draft -> willPay ABI + API validation', () => {
    expect(DEFAULT_POLICY_DRAFT.maxGasLimit).toBe('300000');
    for (const preset of ATTACK_PRESETS) {
      expect(preset.sponsor).toBe(PHAROS_ATLANTIC.contracts.challengeSponsor);
      const { draft, policyDraft } = contextToEditableDraft(
        preset.sponsor,
        preset.ctx,
        preset.policy,
      );
      expect(policyDraft.maxGasLimit).toBe('300000');
      const encoded = tryEncodeWillPayFromDraft(draft);
      expect(encoded.ok).toBe(true);
      if (encoded.ok) {
        expect(encoded.calldata.startsWith(PHAROS_ATLANTIC.willPaySelector)).toBe(
          true,
        );
      }

      const payload = buildPreflightRequestPayload(draft, policyDraft);
      const validated = validatePreflightPayload(payload);
      expect(validated.ok).toBe(true);
    }
  });

  it('builds honest Instant Audit SUBMISSION_PROOF.md without fabricating live A/B/C txs', () => {
    const built = buildHonestCockpitBundle({
      pool: {
        blockNumber: '4200000',
        rpcUrl: PHAROS_ATLANTIC.rpcUrl,
        faucetSponsor: {
          address: PHAROS_ATLANTIC.contracts.faucetSponsor,
          balanceWei: '1000000000000000000',
          hasCode: true,
        },
        targetedSponsor: {
          address: PHAROS_ATLANTIC.contracts.targetedSponsor,
          balanceWei: '2000000000000000000',
          hasCode: true,
        },
        sponsorVault: {
          address: PHAROS_ATLANTIC.contracts.sponsorVault,
          balanceWei: '5000000000000000000',
          hasCode: true,
        },
        challengeSponsor: {
          address: PHAROS_ATLANTIC.contracts.challengeSponsor,
          balanceWei: '0',
          hasCode: true,
          lockedBalanceWei: '410000000000000000000',
        },
      },
      latestVerdict: null,
      latestInspection: null,
    });

    expect(built.markdown).toContain('# Pharos FlightCheck — Submission Proof');
    expect(built.markdown).toContain('Native 0x53 RLP Signer READY');
    expect(built.markdown).toContain('ChallengeSponsor');
    expect(built.markdown).toContain('4200000');
  });

  it('keeps accountBControl pending even when latestInspection is a successful X-Ray report', () => {
    const sample = VERIFIED_ATLANTIC_SAMPLES[0]!;
    const built = buildHonestCockpitBundle({
      pool: null,
      latestVerdict: null,
      latestInspection: {
        txHash: sample.txHash,
        explorerUrl: sample.explorerUrl,
        blockNumber: '5200100',
        transactionIndex: 1,
        txType: '0x53',
        status: 'success',
        from: DEFAULT_REFERENCE_SENDER,
        to: PHAROS_ATLANTIC.contracts.defaultReferenceApp,
        sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
        target: PHAROS_ATLANTIC.contracts.defaultReferenceApp,
        gasUsed: '97262',
        effectiveGasPrice: '1000000000',
        totalFeeWei: '97262000000000',
        senderBalance: {
          address: DEFAULT_REFERENCE_SENDER,
          beforeWei: '1000000000000000',
          afterWei: '1000000000000000',
          deltaWei: '0',
        },
        senderDeltaWei: '0',
        sponsorDeltaMatchesFee: true,
        quotaDrainedOnRevert: false,
        feePayerClass: 'SPONSOR_PAID_SUCCESS',
        evidenceSource: 'live-snapshot',
        decodedLog: null,
        decodedWillPay: null,
        narrative: sample.summary,
      },
    });

    expect(built.bundle.accountBControl.passed).toBe(false);
    expect(built.bundle.accountBControl.txHash).toBeUndefined();
    expect(built.bundle.accountBControl.attribution).toBeUndefined();
    expect(built.bundle.boundaries).toHaveLength(1);
    expect(built.bundle.boundaries[0]!.txHash).toBe(sample.txHash);
    expect(built.bundle.boundaries[0]!.attribution?.feePayerClass).toBe(
      'SPONSOR_PAID_SUCCESS',
    );
  });

  it('parses serialized receipts.json back into a valid SubmissionProofBundle and rejects secrets', () => {
    const sampleBundle: SubmissionProofBundle = {
      generatedAt: '2026-12-14T12:00:00.000Z',
      network: {
        name: PHAROS_ATLANTIC.name,
        chainId: PHAROS_ATLANTIC.chainId,
        rpcUrl: PHAROS_ATLANTIC.rpcUrl,
        explorerUrl: PHAROS_ATLANTIC.explorerUrl,
      },
      accountBAddress: DEFAULT_REFERENCE_SENDER,
      snapshots: [
        {
          label: 'Account B',
          role: 'Control',
          address: DEFAULT_REFERENCE_SENDER,
          balanceWei: 1000n,
          nonce: 1n,
          isActivated: true,
        },
      ],
      accountBControl: {
        boundary: 'Control',
        title: 'Account B mint(5)',
        passed: true,
        txHash: VERIFIED_ATLANTIC_SAMPLES[0]!.txHash,
        notes: 'Clean control tx',
      },
      boundaries: [
        {
          boundary: 'Boundary A1',
          title: 'Identity spoof',
          passed: true,
          notes: 'Blocked locally',
        },
      ],
      reproCommands: ['pnpm cli verify --out SUBMISSION_PROOF.md'],
    };

    const json = JSON.stringify(sampleBundle, (_k, v) =>
      typeof v === 'bigint' ? v.toString() : v,
    );
    const parsed = parseImportedProofBundle(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.bundle.snapshots[0]!.balanceWei).toBe(1000n);
      const md = generateSubmissionProofMarkdown(parsed.bundle);
      expect(md).toContain(VERIFIED_ATLANTIC_SAMPLES[0]!.txHash);
    }

    const poisonedJson = json.replace(
      'Clean control tx',
      'ACCOUNT_A_PRIVATE_KEY=0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    );
    const rejected = parseImportedProofBundle(poisonedJson);
    expect(rejected.ok).toBe(false);

    // Malformed nested verdict: {}
    const badVerdictBundle = JSON.parse(json) as Record<string, unknown>;
    (badVerdictBundle.accountBControl as Record<string, unknown>).verdict = {};
    expect(parseImportedProofBundle(JSON.stringify(badVerdictBundle)).ok).toBe(
      false,
    );

    // Array accountBControl: []
    const arrayControlBundle = JSON.parse(json) as Record<string, unknown>;
    arrayControlBundle.accountBControl = [];
    expect(parseImportedProofBundle(JSON.stringify(arrayControlBundle)).ok).toBe(
      false,
    );

    // javascript: explorerUrl
    const jsUrlBundle = JSON.parse(json) as Record<string, unknown>;
    (jsUrlBundle.accountBControl as Record<string, unknown>).explorerUrl =
      'javascript:alert(1)';
    expect(parseImportedProofBundle(JSON.stringify(jsUrlBundle)).ok).toBe(false);

    // Malformed txHash
    const badTxBundle = JSON.parse(json) as Record<string, unknown>;
    (badTxBundle.accountBControl as Record<string, unknown>).txHash = '0x1234';
    expect(parseImportedProofBundle(JSON.stringify(badTxBundle)).ok).toBe(false);

    // JSON-escaped seed phrase
    const escapedSeedBundle = JSON.parse(json) as Record<string, unknown>;
    escapedSeedBundle.notes =
      'leaked "abandon ability able about above absent absorb abstract absurd abuse access accident"';
    expect(
      parseImportedProofBundle(JSON.stringify(escapedSeedBundle)).ok,
    ).toBe(false);

    // Malformed verdict.checks array item & non-object concurrencyRace & > 1 MiB file
    const badChecksBundle = JSON.parse(json) as Record<string, unknown>;
    (badChecksBundle.accountBControl as Record<string, unknown>).verdict = {
      verdict: 'ALLOW',
      safeToBroadcast: true,
      estimatedQuotaRisk: 'NONE',
      summary: 'ok',
      checks: [null],
    };
    expect(parseImportedProofBundle(JSON.stringify(badChecksBundle)).ok).toBe(
      false,
    );

    const badRaceBundle = JSON.parse(json) as Record<string, unknown>;
    badRaceBundle.concurrencyRace = [];
    expect(parseImportedProofBundle(JSON.stringify(badRaceBundle)).ok).toBe(
      false,
    );

    const oversizedBundle = 'x'.repeat(1_048_577);
    expect(parseImportedProofBundle(oversizedBundle).ok).toBe(false);
  });

  it('rejects invalid policyDraft maxGasLimit and maxGasInflationRatio instead of silently coercing', () => {
    const preset = ATTACK_PRESETS[0]!;
    const { draft, policyDraft } = contextToEditableDraft(
      preset.sponsor,
      preset.ctx,
      preset.policy,
    );

    expect(validatePolicyDraft(policyDraft).ok).toBe(true);
    expect(
      validatePolicyDraft({ ...policyDraft, maxGasLimit: 'not-a-number' }).ok,
    ).toBe(false);
    expect(
      validatePolicyDraft({ ...policyDraft, maxGasInflationRatio: '-3' }).ok,
    ).toBe(false);
    expect(
      validatePolicyDraft({ ...policyDraft, maxGasInflationRatio: '0' }).ok,
    ).toBe(false);

    expect(() =>
      buildPreflightRequestPayload(draft, {
        ...policyDraft,
        maxGasLimit: 'bad',
      }),
    ).toThrow();
    expect(() =>
      buildPreflightRequestPayload(draft, {
        ...policyDraft,
        maxGasInflationRatio: '0',
      }),
    ).toThrow();
  });
});
