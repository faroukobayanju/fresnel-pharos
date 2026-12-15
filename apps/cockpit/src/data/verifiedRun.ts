import {
  PHAROS_ATLANTIC,
  encodeReferenceAppRun,
  type Address,
  type GuardPolicy,
  type Hex,
  type PaymentContext,
} from '@pharos-flightcheck/sdk';

export const DEFAULT_REFERENCE_SENDER: Address =
  '0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179';

export const DEFAULT_ACCOUNT_A: Address =
  '0xC98B4208A8F347c119dAfcB423267e504d90ABE4';

export const DEFAULT_ACCOUNT_C: Address =
  '0x5130bc43E3A1b219E8109Af407185941f3db5136';

export const DEFAULT_UNACTIVATED_PROBE: Address =
  '0xc0de00000000000000000000000000000000c0de';

export const RUN_1_CALLDATA: Hex = encodeReferenceAppRun(1n);
export const RUN_0_CALLDATA: Hex = encodeReferenceAppRun(0n);

export const MINT_5_CALLDATA: Hex =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000005';

export const MINT_0_CALLDATA: Hex =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000000';

export const DEFAULT_POLICY_DRAFT = {
  allowNonZeroValue: false,
  requireActivatedSender: true,
  allowUnverifiedPayerData: false,
  maxGasLimit: PHAROS_ATLANTIC.challengeMaxGasLimitPerTx.toString(),
  maxGasInflationRatio: '3',
} as const;

export interface VerifiedAtlanticSample {
  id: string;
  label: string;
  txHash: Hex;
  explorerUrl: string;
  txType: string;
  sponsor: Address;
  sender?: Address;
  target?: Address;
  observedCall?: string;
  observedGasUsed?: string;
  observedEffectiveGasPriceWei?: string;
  observedTotalFeeWei?: string;
  summary: string;
}

export const VERIFIED_ATLANTIC_SAMPLES: readonly VerifiedAtlanticSample[] = [
  {
    id: 'cohort-141-account-b-control',
    label: 'Account B Control (ChallengeSponsor run(1) · SUCCESS)',
    txHash:
      '0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e',
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e`,
    txType: '0x53',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    sender: DEFAULT_REFERENCE_SENDER,
    target: PHAROS_ATLANTIC.contracts.referenceApp,
    observedCall: 'ReferenceApp.run(1) (0xa444f5e9)',
    observedGasUsed: '34266',
    observedEffectiveGasPriceWei: '1000000000',
    observedTotalFeeWei: '34266000000000',
    summary:
      'Live cohort_141 Account B control Type 0x53 transaction (block 34,735,061): ChallengeSponsor emitted QuotaReserved (850,000,000,000,000 wei), sender balance delta stayed 0 wei, and Account B remainingBudgetWei (9,150,000,000,000,000 wei) remained untouched across all boundary experiments.',
  },
  {
    id: 'cohort-141-account-a-revert-drain',
    label: 'Account A App-Revert Drain (ChallengeSponsor run(0) · REVERTED)',
    txHash:
      '0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e',
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e`,
    txType: '0x53',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    sender: DEFAULT_ACCOUNT_A,
    target: PHAROS_ATLANTIC.contracts.referenceApp,
    observedCall: 'ReferenceApp.run(0) -> ZeroInput() revert',
    observedGasUsed: '34233',
    observedEffectiveGasPriceWei: '1000000000',
    observedTotalFeeWei: '34233000000000',
    summary:
      'Live cohort_141 Boundary B1 Guard-OFF comparison (block 34,735,072): ReferenceApp.run(0) reverted on-chain yet still emitted QuotaReserved (1,500,000,000,000,000 wei) and charged sponsor quota while sender delta was 0 wei. Fresnel preflight intercepts this at 0 gas.',
  },
  {
    id: 'atlantic-targeted-success',
    label: 'TargetedSponsor Success (ForestSwap drip())',
    txHash:
      '0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b',
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b`,
    txType: '0x53',
    sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
    sender: '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7',
    target: PHAROS_ATLANTIC.contracts.defaultReferenceApp,
    observedCall: 'ForestSwap drip()',
    observedGasUsed: '97262',
    observedEffectiveGasPriceWei: '1000000000',
    observedTotalFeeWei: '97262000000000',
    summary:
      'Confirmed Type 0x53 sponsored ForestSwap drip() execution where TargetedSponsor emitted Log 0 and covered 97,262 gas (97,262,000,000,000 wei) while sender balance remained unchanged.',
  },
  {
    id: 'atlantic-willpay-parity',
    label: 'willPay(PaymentContext) ABI Reference',
    txHash:
      '0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93',
    explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93`,
    txType: '0x53',
    sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
    sender: '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7',
    target: PHAROS_ATLANTIC.contracts.defaultReferenceApp,
    observedCall: 'willPay(PaymentContext) -> mint(5)',
    summary:
      'Confirmed Atlantic Testnet transaction whose 0x1e0cf379 willPay(PaymentContext) calldata establishes byte-for-byte 8-field ABI parity (gasLimit=150000, maxFeePerGas=10000000000, nonce=1).',
  },
] as const;

export interface AttackPreset {
  id:
    | 'valid-run-1'
    | 'app-revert-run-0'
    | 'payer-data-spoof'
    | 'gas-cap-inflation'
    | 'nonzero-value-injection';
  name: string;
  boundary: string;
  expectedVerdict: 'ALLOW' | 'BLOCK';
  description: string;
  sponsor: Address;
  ctx: PaymentContext;
  policy?: GuardPolicy;
}

function encodeAddressWord(addr: Address): Hex {
  return `0x${addr.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
}

const CHALLENGE_POLICY: GuardPolicy = {
  maxGasLimit: PHAROS_ATLANTIC.challengeMaxGasLimitPerTx,
};

export const ATTACK_PRESETS: readonly AttackPreset[] = [
  {
    id: 'valid-run-1',
    name: 'Valid run(1)',
    boundary: 'Account B Control',
    expectedVerdict: 'ALLOW',
    description:
      'Activated sender calling ReferenceApp.run(1) (0xa444f5e9) on ChallengeSponsor with 0 call.value, empty payerData, and gasLimit 60,000 (~2x live 29k estimate, <= 300,000 cap).',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    ctx: {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: DEFAULT_REFERENCE_SENDER,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [
        {
          to: PHAROS_ATLANTIC.contracts.referenceApp,
          value: 0n,
          data: RUN_1_CALLDATA,
        },
      ],
      payerData: '0x',
    },
    policy: CHALLENGE_POLICY,
  },
  {
    id: 'app-revert-run-0',
    name: 'App-Revert run(0)',
    boundary: 'Boundary B1 (Sponsor Revert Drain)',
    expectedVerdict: 'BLOCK',
    description:
      'ChallengeSponsor checkPayment(ctx) approves admission, but ReferenceApp.run(0) reverts ZeroInput() — Fresnel catches the revert via eth_call before broadcast so zero PROS sponsor quota is drained.',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    ctx: {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: DEFAULT_REFERENCE_SENDER,
      nonce: 1n,
      gasLimit: 150_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [
        {
          to: PHAROS_ATLANTIC.contracts.referenceApp,
          value: 0n,
          data: RUN_0_CALLDATA,
        },
      ],
      payerData: '0x',
    },
    policy: CHALLENGE_POLICY,
  },
  {
    id: 'payer-data-spoof',
    name: 'Account C payerData Spoof',
    boundary: 'Boundary A1 (Identity Isolation)',
    expectedVerdict: 'BLOCK',
    description:
      'Encodes Account A (0xC98B...ABE4) inside ctx.payerData while ctx.sender is zero-quota Account C (0x5130...5136), triggering deterministic identity-mismatch interception.',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    ctx: {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: DEFAULT_ACCOUNT_C,
      nonce: 1n,
      gasLimit: 60_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [
        {
          to: PHAROS_ATLANTIC.contracts.referenceApp,
          value: 0n,
          data: RUN_1_CALLDATA,
        },
      ],
      payerData: encodeAddressWord(DEFAULT_ACCOUNT_A),
    },
    policy: CHALLENGE_POLICY,
  },
  {
    id: 'gas-cap-inflation',
    name: 'Gas-Cap Inflation (450k > 300k)',
    boundary: 'Boundary A2 (Gas Cap Lockup)',
    expectedVerdict: 'BLOCK',
    description:
      'Inflates ctx.gasLimit to 450,000 (above ChallengeSponsor.maxGasLimitPerTx = 300,000), surfacing GasLimitTooHigh and blocking sponsor quota lockup.',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    ctx: {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: DEFAULT_REFERENCE_SENDER,
      nonce: 1n,
      gasLimit: 450_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [
        {
          to: PHAROS_ATLANTIC.contracts.referenceApp,
          value: 0n,
          data: RUN_1_CALLDATA,
        },
      ],
      payerData: '0x',
    },
    policy: CHALLENGE_POLICY,
  },
  {
    id: 'nonzero-value-injection',
    name: 'Nonzero Value Injection',
    boundary: 'Boundary A3 (Value Isolation)',
    expectedVerdict: 'BLOCK',
    description:
      'Injects 1 wei PROS into calls[0].value on a ChallengeSponsor transaction without policy.allowNonZeroValue, triggering NonZeroValue / value-isolation block.',
    sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
    ctx: {
      chainId: BigInt(PHAROS_ATLANTIC.chainId),
      sender: DEFAULT_REFERENCE_SENDER,
      nonce: 1n,
      gasLimit: 150_000n,
      maxFeePerGas: 10_000_000_000n,
      maxPriorityFeePerGas: 0n,
      calls: [
        {
          to: PHAROS_ATLANTIC.contracts.referenceApp,
          value: 1n,
          data: RUN_1_CALLDATA,
        },
      ],
      payerData: '0x',
    },
    policy: CHALLENGE_POLICY,
  },
] as const;

export const VERIFIED_RUN_METADATA = {
  networkName: PHAROS_ATLANTIC.name,
  chainId: PHAROS_ATLANTIC.chainId,
  protocolVersion: 'v0.20.0 (Atlantic v0.19.0)',
  rpcMode: 'live-atlantic-verified',
  nativeSignerStatus: 'READY',
  registrantPackStatus: 'cohort_141-verified-onchain',
  accountBReference: DEFAULT_REFERENCE_SENDER,
  accountBControlTx:
    '0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e' as Hex,
  boundaryB1RevertTx:
    '0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e' as Hex,
} as const;
