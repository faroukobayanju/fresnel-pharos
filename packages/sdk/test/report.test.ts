import { describe, expect, it } from 'vitest';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import {
  SecretLeakError,
  assertNoSecrets,
  generateSubmissionProofMarkdown,
  isSafeHttpUrl,
  serializeProofBundleJson,
} from '../src/report.js';
import * as sdk from '../src/index.js';
import type {
  Address,
  FeeAttributionReport,
  Hex,
  SubmissionProofBundle,
} from '../src/types.js';

const ACCOUNT_A = '0x1111111111111111111111111111111111111111' as Address;
const ACCOUNT_B = '0x2222222222222222222222222222222222222222' as Address;
const ACCOUNT_C = '0x3333333333333333333333333333333333333333' as Address;
const TARGET_APP = PHAROS_ATLANTIC.contracts.defaultReferenceApp;

const TX_CONTROL =
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Hex;
const TX_BOUNDARY_A2 =
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Hex;
const TX_BOUNDARY_B1 =
  '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' as Hex;
const TX_BOUNDARY_B2 =
  '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' as Hex;
const TX_RACE_1 =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' as Hex;
const TX_RACE_2 =
  '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' as Hex;

function makeReport(overrides: Partial<FeeAttributionReport>): FeeAttributionReport {
  const txHash = overrides.txHash ?? TX_CONTROL;
  return {
    txHash,
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${txHash}`,
    blockNumber: 123456n,
    transactionIndex: 1,
    txType: '0x53',
    status: 'success',
    from: ACCOUNT_B,
    to: TARGET_APP,
    sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
    target: TARGET_APP,
    gasUsed: 50_000n,
    effectiveGasPrice: 1_000_000_000n,
    totalFeeWei: 50_000_000_000_000n,
    senderBalance: {
      address: ACCOUNT_B,
      beforeWei: 100_000_000_000_000_000n,
      afterWei: 100_000_000_000_000_000n,
      deltaWei: 0n,
    },
    sponsorBalance: {
      address: PHAROS_ATLANTIC.contracts.sponsorVault,
      beforeWei: 5_000_000_000_000_000_000n,
      afterWei: 4_999_950_000_000_000_000n,
      deltaWei: -50_000_000_000_000n,
    },
    senderDeltaWei: 0n,
    sponsorDeltaMatchesFee: true,
    quotaDrainedOnRevert: false,
    feePayerClass: 'SPONSOR_PAID_SUCCESS',
    evidenceSource: 'live-snapshot',
    decodedLog: {
      sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
      sender: ACCOUNT_B,
      target: TARGET_APP,
      feeOrFlag: 1n,
      gasLimit: 120_000n,
    },
    decodedWillPay: null,
    narrative: 'Sponsor covered 50000000000000 wei while Account B delta was 0 wei.',
    ...overrides,
  };
}

function makeSampleBundle(): SubmissionProofBundle {
  const controlAttribution = makeReport({ txHash: TX_CONTROL });
  const b1Attribution = makeReport({
    txHash: TX_BOUNDARY_B1,
    status: 'reverted',
    feePayerClass: 'SPONSOR_PAID_REVERT_DRAIN',
    quotaDrainedOnRevert: true,
    narrative: 'Target reverted; sponsor quota drained 50000000000000 wei.',
  });
  const b2Attribution = makeReport({
    txHash: TX_BOUNDARY_B2,
    status: 'reverted',
    sponsor: null,
    senderBalance: {
      address: ACCOUNT_B,
      beforeWei: 100_000_000_000_000_000n,
      afterWei: 99_950_000_000_000_000n,
      deltaWei: -50_000_000_000_000n,
    },
    sponsorBalance: undefined,
    senderDeltaWei: -50_000_000_000_000n,
    sponsorDeltaMatchesFee: null,
    quotaDrainedOnRevert: false,
    feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
    decodedLog: null,
    narrative: 'Sponsorship rejected; sender paid 50000000000000 wei.',
  });

  const race1Report = makeReport({
    txHash: TX_RACE_1,
    blockNumber: 123500n,
    transactionIndex: 0,
    from: ACCOUNT_A,
    status: 'success',
    feePayerClass: 'SPONSOR_PAID_SUCCESS',
  });
  const race2Report = makeReport({
    txHash: TX_RACE_2,
    blockNumber: 123500n,
    transactionIndex: 1,
    from: ACCOUNT_C,
    status: 'reverted',
    feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
    senderDeltaWei: -50_000_000_000_000n,
    sponsorBalance: undefined,
    sponsorDeltaMatchesFee: null,
    decodedLog: null,
  });

  return {
    generatedAt: '2026-12-14T23:00:00.000Z',
    network: {
      name: PHAROS_ATLANTIC.name,
      chainId: PHAROS_ATLANTIC.chainId,
      rpcUrl: PHAROS_ATLANTIC.rpcUrl,
      explorerUrl: PHAROS_ATLANTIC.explorerUrl,
    },
    accountBAddress: ACCOUNT_B,
    snapshots: [
      {
        label: 'Account A',
        role: 'Primary sponsored sender',
        address: ACCOUNT_A,
        balanceWei: 1_000_000_000_000_000_000n,
        nonce: 4n,
        isActivated: true,
        quotaInfo: '1 remaining daily slot',
      },
      {
        label: 'Account B',
        role: 'Control & boundary test sender',
        address: ACCOUNT_B,
        balanceWei: 100_000_000_000_000_000n,
        nonce: 2n,
        isActivated: true,
        quotaInfo: 'Whitelisted on TargetedSponsor',
      },
      {
        label: 'Account C',
        role: 'Unactivated / unwhitelisted probe',
        address: ACCOUNT_C,
        balanceWei: 0n,
        nonce: 0n,
        isActivated: false,
        quotaInfo: 'No sponsor quota',
      },
    ],
    accountBControl: {
      boundary: 'Control',
      title: 'Account B Sponsored Control Transaction',
      passed: true,
      txHash: TX_CONTROL,
      explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_CONTROL}`,
      verdict: {
        verdict: 'ALLOW',
        safeToBroadcast: true,
        estimatedQuotaRisk: 'NONE',
        estimatedGas: 45_000n,
        checks: [
          {
            id: 'chain-id',
            name: 'Chain ID Verification',
            severity: 'PASS',
            passed: true,
            message: 'Chain ID matches 688689.',
          },
        ],
        summary: 'All 7 preflight checks passed.',
      },
      attribution: controlAttribution,
      notes: 'Clean sponsored baseline transaction from Account B.',
    },
    boundaries: [
      {
        boundary: 'Boundary A',
        title: 'Identity Spoof & Non-Zero Call Value Isolation',
        passed: true,
        verdict: {
          verdict: 'BLOCK',
          safeToBroadcast: false,
          estimatedQuotaRisk: 'SPONSOR_REVERT_DRAIN',
          checks: [
            {
              id: 'value-isolation',
              name: 'Value Isolation',
              severity: 'BLOCK',
              passed: false,
              message: 'Unauthorized non-zero call.value detected on call #0.',
              remediation: 'Set call.value to 0n.',
            },
            {
              id: 'payer-data-identity',
              name: 'PayerData Identity Consistency',
              severity: 'BLOCK',
              passed: false,
              message: `Potential Boundary A identity spoof: payerData encodes [${ACCOUNT_A}] which differs from ctx.sender (${ACCOUNT_B}).`,
            },
          ],
          summary: 'Blocked by 2 preflight check(s) (value-isolation, payer-data-identity).',
        },
        txHash: TX_BOUNDARY_A2,
        explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_BOUNDARY_A2}`,
        notes: 'Preflight guard blocked broadcast in enforce mode; bypass probe recorded.',
      },
      {
        boundary: 'Boundary B-1',
        title: 'App-Level Revert Sponsor Quota Drain',
        passed: true,
        txHash: TX_BOUNDARY_B1,
        explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_BOUNDARY_B1}`,
        attribution: b1Attribution,
        notes: 'Target reverted on-chain and drained sponsor vault while sender delta remained 0.',
      },
      {
        boundary: 'Boundary B-2',
        title: 'Rejected Sponsorship Sender-Paid Fee',
        passed: true,
        txHash: TX_BOUNDARY_B2,
        explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_BOUNDARY_B2}`,
        attribution: b2Attribution,
        notes: 'Sponsor declined; sender bore full execution fee.',
      },
    ],
    concurrencyRace: {
      entries: [
        {
          label: 'Account A',
          txHash: TX_RACE_1,
          blockNumber: 123500n,
          transactionIndex: 0,
          status: 'success',
          feePayerClass: 'SPONSOR_PAID_SUCCESS',
          report: race1Report,
        },
        {
          label: 'Account C',
          txHash: TX_RACE_2,
          blockNumber: 123500n,
          transactionIndex: 1,
          status: 'reverted',
          feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED',
          report: race2Report,
        },
      ],
      sameBlock: true,
      approvedCount: 1,
      winnerLabel: 'Account A',
      invariantHolds: true,
      explanation:
        'Single-winner invariant holds: Account A won at transactionIndex 0 in block 123500.',
    },
    reproCommands: [
      'pnpm --filter @pharos-flightcheck/cli start -- preflight --sender 0x2222222222222222222222222222222222222222',
      'pnpm --filter @pharos-flightcheck/cli start -- prove --out SUBMISSION_PROOF.md',
    ],
    notes: 'All live Atlantic evidence collected without exposing private keys.',
  };
}

describe('generateSubmissionProofMarkdown', () => {
  it('renders all 7 required Submission Proof sections with Atlantic links and attribution details', () => {
    const bundle = makeSampleBundle();
    const md = generateSubmissionProofMarkdown(bundle);

    // 1. Network & Sponsor Contracts table
    expect(md).toContain('688689');
    expect(md).toContain('PROS');
    expect(md).toContain('ChallengeSponsor');
    expect(md).toContain(PHAROS_ATLANTIC.contracts.challengeSponsor);
    expect(md).toContain('SponsorRegistry');
    expect(md).toContain('ReferenceApp');
    expect(md).toContain(PHAROS_ATLANTIC.contracts.referenceApp);
    expect(md).toContain('FaucetSponsor');
    expect(md).toContain(PHAROS_ATLANTIC.contracts.faucetSponsor);
    expect(md).toContain('TargetedSponsor');
    expect(md).toContain(PHAROS_ATLANTIC.contracts.targetedSponsor);
    expect(md).toContain('SponsorVault');
    expect(md).toContain(PHAROS_ATLANTIC.contracts.sponsorVault);

    // 2. Initial Account & Quota Snapshots
    expect(md).toContain('Account A');
    expect(md).toContain(ACCOUNT_A);
    expect(md).toContain('Account B');
    expect(md).toContain(ACCOUNT_B);
    expect(md).toContain('Account C');
    expect(md).toContain(ACCOUNT_C);
    expect(md).toContain('1 remaining daily slot');

    // 3. Account B Control Transaction
    expect(md).toContain('Account B Control Transaction');
    expect(md).toContain(`${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_CONTROL}`);
    expect(md).toContain('SPONSOR_PAID_SUCCESS');

    // 4. Boundary A
    expect(md).toContain('Boundary A');
    expect(md).toContain('BLOCK');
    expect(md).toContain('value-isolation');
    expect(md).toContain('payer-data-identity');
    expect(md).toContain(`${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_BOUNDARY_A2}`);

    // 5. Boundary B reconciliation
    expect(md).toContain('Boundary B');
    expect(md).toContain('SPONSOR_PAID_REVERT_DRAIN');
    expect(md).toContain('SENDER_PAID_DIRECT_OR_REJECTED');
    expect(md).toContain('-50000000000000');
    expect(md).toContain(`${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_BOUNDARY_B1}`);
    expect(md).toContain(`${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_BOUNDARY_B2}`);

    // 6. Optional Bonus C order table
    expect(md).toContain('Bonus C');
    expect(md).toContain('123500');
    expect(md).toContain(`${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_RACE_1}`);
    expect(md).toContain(`${PHAROS_ATLANTIC.explorerUrl}/tx/${TX_RACE_2}`);
    expect(md).toContain('Single-winner invariant holds');

    // 7. Fee-Attribution Write-Up & CLI repro commands
    expect(md).toContain('Fee-Attribution Write-Up');
    expect(md).toContain('approved sponsored');
    expect(md).toContain('app-revert sponsor drain');
    expect(md).toContain('rejected sender-paid');
    expect(md).toContain('pnpm --filter @pharos-flightcheck/cli start -- preflight');
    expect(md).toContain('pnpm --filter @pharos-flightcheck/cli start -- prove');
  });

  it('throws SecretLeakError if any secret leaks into bundle fields', () => {
    const leakyBundle = makeSampleBundle();
    leakyBundle.notes =
      'debug ACCOUNT_A_PRIVATE_KEY=0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';

    expect(() => generateSubmissionProofMarkdown(leakyBundle)).toThrow(
      SecretLeakError,
    );
  });

  it('handles bundles without concurrencyRace gracefully', () => {
    const bundle = makeSampleBundle();
    delete bundle.concurrencyRace;
    const md = generateSubmissionProofMarkdown(bundle);

    expect(md).toContain('Bonus C');
    expect(md).toContain('Not executed');
  });

  it('partitions Boundary A1/A2 and Boundary B1/B2 (no separator) into sections 4 and 5', () => {
    const bundle = makeSampleBundle();
    bundle.boundaries = [
      {
        boundary: 'Boundary A1',
        title: 'Identity Spoof Isolation',
        passed: true,
        notes: 'Blocked spoofed payerData.',
      },
      {
        boundary: 'Boundary A2',
        title: 'Call Value Isolation',
        passed: true,
        notes: 'Blocked non-zero call.value.',
      },
      {
        boundary: 'Boundary B1',
        title: 'App-Revert Sponsor Drain',
        passed: true,
        txHash: TX_BOUNDARY_B1,
        notes: 'Sponsor paid on app revert.',
      },
      {
        boundary: 'Boundary B2',
        title: 'Rejected Sender Fee',
        passed: true,
        txHash: TX_BOUNDARY_B2,
        notes: 'Sender paid on rejected sponsorship.',
      },
    ];

    const md = generateSubmissionProofMarkdown(bundle);
    expect(md).not.toContain('Additional Boundary Checks');
    expect(md).not.toContain('No Boundary A records supplied');
    expect(md).not.toContain('No Boundary B records supplied');

    const sec4Start = md.indexOf('## 4. Boundary A');
    const sec5Start = md.indexOf('## 5. Boundary B');
    const sec6Start = md.indexOf('## 6. Optional Bonus C');
    expect(sec4Start).toBeGreaterThan(-1);
    expect(sec5Start).toBeGreaterThan(sec4Start);
    expect(sec6Start).toBeGreaterThan(sec5Start);

    const sec4 = md.slice(sec4Start, sec5Start);
    const sec5 = md.slice(sec5Start, sec6Start);

    expect(sec4).toContain('Boundary A1');
    expect(sec4).toContain('Boundary A2');
    expect(sec4).not.toContain('Boundary B1');
    expect(sec4).not.toContain('Boundary B2');

    expect(sec5).toContain('Boundary B1');
    expect(sec5).toContain('Boundary B2');
    expect(sec5).not.toContain('Boundary A1');
    expect(sec5).not.toContain('Boundary A2');
  });

  it('rejects javascript: and data: URLs via isSafeHttpUrl and never emits unsafe markdown links', () => {
    expect(isSafeHttpUrl('https://atlantic.pharosscan.xyz')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:8545')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);

    const bundle = makeSampleBundle();
    bundle.network.explorerUrl = 'javascript:alert(1)';
    bundle.accountBControl.explorerUrl = 'javascript:alert(2)';
    if (bundle.accountBControl.attribution) {
      bundle.accountBControl.attribution.explorerUrl = 'data:text/html,evil';
    }
    bundle.boundaries[0]!.explorerUrl = 'javascript:alert(3)';

    const md = generateSubmissionProofMarkdown(bundle);
    expect(md.toLowerCase()).not.toContain('javascript:');
    expect(md.toLowerCase()).not.toContain('data:text/html');
    expect(md).toContain(TX_CONTROL);
  });

  it('neutralizes triple-backticks, newlines, and pipes in header fields, cells, and reproCommands', () => {
    const bundle = makeSampleBundle();
    bundle.network.name = 'Pharos\n## Injected Heading\n```bash';
    bundle.notes = 'Line1\nLine2 ```evil';
    bundle.reproCommands = [
      'pnpm cli monitor\n```\n## Injected Section',
    ];

    const md = generateSubmissionProofMarkdown(bundle);
    expect(md).not.toMatch(/^## Injected Heading/m);
    expect(md).not.toMatch(/^## Injected Section/m);
    // Only the single opening and closing bash fence in section 7 should exist
    expect(md.match(/```/g)).toHaveLength(2);
  });
});

describe('assertNoSecrets', () => {
  it('allows valid 32-byte tx hashes, explorer links, log topics, and redacted placeholders', () => {
    const safeReport = [
      `Explorer: https://atlantic.pharosscan.xyz/tx/${TX_CONTROL}`,
      `txHash: ${TX_BOUNDARY_B1}`,
      `topic0: ${PHAROS_ATLANTIC.targetedSponsorLogTopic0}`,
      `ACCOUNT_B_ADDRESS=${ACCOUNT_B}`,
      'PHAROS_RPC_URL=https://atlantic.dplabs-internal.com',
      'PRIVATE_KEY=[REDACTED]',
      'ACCOUNT_A_PRIVATE_KEY=$ACCOUNT_A_PRIVATE_KEY',
      'ACCOUNT_B_PRIVATE_KEY=<set-in-env>',
    ].join('\n');

    expect(() => assertNoSecrets(safeReport)).not.toThrow();
  });

  it('throws SecretLeakError on raw PRIVATE_KEY and ACCOUNT_*_PRIVATE_KEY leaks', () => {
    const leaks = [
      'PRIVATE_KEY=0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      'PRIVATE_KEY: 0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      'ACCOUNT_A_PRIVATE_KEY=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'ACCOUNT_B_PRIVATE_KEY="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"',
      '{"privateKey":"0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}',
      'pnpm cli --private-key 0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    ];

    for (const sample of leaks) {
      expect(() => assertNoSecrets(sample)).toThrow(SecretLeakError);
    }
  });

  it('throws SecretLeakError on mnemonic and seed phrase patterns', () => {
    const mnemonicSamples = [
      'MNEMONIC="abandon ability able about above absent absorb abstract absurd abuse access accident"',
      'mnemonic: legal winner thank year wave sausage worth useful legal winner thank yellow',
      'seed_phrase=witch collapse practice feed shame open despair creek road again ice least',
      'seed phrase: witch collapse practice feed shame open despair creek road again ice least',
      '"abandon ability able about above absent absorb abstract absurd abuse access accident"',
      JSON.stringify({
        notes:
          'leaked "abandon ability able about above absent absorb abstract absurd abuse access accident"',
      }),
      '{"notes":"\\"abandon ability able about above absent absorb abstract absurd abuse access accident\\""}',
    ];

    for (const sample of mnemonicSamples) {
      expect(() => assertNoSecrets(sample)).toThrow(SecretLeakError);
    }
  });
});

describe('serializeProofBundleJson & SDK barrel exports', () => {
  it('serializes bigint fields cleanly and enforces secret hygiene', () => {
    const bundle = makeSampleBundle();
    const json = serializeProofBundleJson(bundle);
    const parsed = JSON.parse(json) as {
      accountBAddress: string;
      snapshots: Array<{ balanceWei: string; nonce: string }>;
    };

    expect(parsed.accountBAddress).toBe(ACCOUNT_B);
    expect(parsed.snapshots[0]?.balanceWei).toBe('1000000000000000000');
    expect(parsed.snapshots[0]?.nonce).toBe('4');
  });

  it('exports all public SDK modules from index.ts', () => {
    expect(sdk.PHAROS_ATLANTIC).toBe(PHAROS_ATLANTIC);
    expect(typeof sdk.FlightCheckRpcClient).toBe('function');
    expect(typeof sdk.runPreflight).toBe('function');
    expect(typeof sdk.withSponsorGuard).toBe('function');
    expect(typeof sdk.analyzeFeeAttribution).toBe('function');
    expect(typeof sdk.reconstructRaceOrder).toBe('function');
    expect(typeof sdk.executeConcurrencyRace).toBe('function');
    expect(typeof sdk.create0x53Signer).toBe('function');
    expect(typeof sdk.signSponsoredTransaction).toBe('function');
    expect(typeof sdk.decodeSponsoredTransaction).toBe('function');
    expect(typeof sdk.encodeReferenceAppRun).toBe('function');
    expect(typeof sdk.decodeQuotaReservedLog).toBe('function');
    expect(typeof sdk.encodeWillPayCall).toBe('function');
    expect(typeof sdk.generateSubmissionProofMarkdown).toBe('function');
    expect(typeof sdk.assertNoSecrets).toBe('function');
    expect(typeof sdk.serializeProofBundleJson).toBe('function');
    expect(sdk.SecretLeakError).toBe(SecretLeakError);
  });
});
