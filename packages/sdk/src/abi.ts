import {
  decodeAbiParameters,
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  toFunctionSelector,
} from 'viem';
import { PHAROS_ATLANTIC } from './constants.js';
import type {
  Address,
  Hex,
  PaymentContext,
  QuotaReservedLogEvent,
  TargetedSponsorLogEvent,
} from './types.js';

const PAYMENT_CONTEXT_TUPLE_TYPE = {
  name: 'ctx',
  type: 'tuple',
  components: [
    { name: 'chainId', type: 'uint256' },
    { name: 'sender', type: 'address' },
    // Verified byte-for-byte against Atlantic tx 0x9c0a32a1...1b93 (selector 0x1e0cf379)
    { name: 'nonce', type: 'uint64' },
    { name: 'gasLimit', type: 'uint64' },
    { name: 'maxFeePerGas', type: 'uint256' },
    { name: 'maxPriorityFeePerGas', type: 'uint256' },
    {
      name: 'calls',
      type: 'tuple[]',
      components: [
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'data', type: 'bytes' },
      ],
    },
    { name: 'payerData', type: 'bytes' },
  ],
} as const;

export const WILL_PAY_ABI = [
  {
    type: 'function',
    name: 'willPay',
    stateMutability: 'nonpayable',
    inputs: [PAYMENT_CONTEXT_TUPLE_TYPE],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

export const WILL_PAY_SELECTOR: Hex = toFunctionSelector(WILL_PAY_ABI[0]);

export const CHALLENGE_DECISION_LABELS = [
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
] as const;

export type ChallengeDecisionLabel = (typeof CHALLENGE_DECISION_LABELS)[number];

export interface DecodedChallengeDecision {
  decisionCode: number;
  decision: ChallengeDecisionLabel;
  remainingWei: bigint;
}

export const CHALLENGE_SPONSOR_ABI = [
  {
    type: 'function',
    name: 'checkPayment',
    stateMutability: 'view',
    inputs: [PAYMENT_CONTEXT_TUPLE_TYPE],
    outputs: [
      { name: 'decision', type: 'uint8' },
      { name: 'remainingWei', type: 'uint256' },
    ],
  },
  {
    type: 'function',
    name: 'remainingBudgetWei',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'paused',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'allowedTarget',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'allowedSelector',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes4' }],
  },
  {
    type: 'function',
    name: 'maxGasLimitPerTx',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'event',
    name: 'QuotaReserved',
    anonymous: false,
    inputs: [
      { name: 'sender', type: 'address', indexed: true },
      { name: 'nonce', type: 'uint64', indexed: true },
      { name: 'reservedWei', type: 'uint256', indexed: false },
      { name: 'remainingWei', type: 'uint256', indexed: false },
    ],
  },
] as const;

export const SPONSOR_REGISTRY_ABI = [
  {
    type: 'function',
    name: 'lockedBalanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'sponsor', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'maxGasPriceOf',
    stateMutability: 'view',
    inputs: [{ name: 'sponsor', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'withdrawalOf',
    stateMutability: 'view',
    inputs: [{ name: 'sponsor', type: 'address' }],
    outputs: [
      { name: 'amount', type: 'uint256' },
      { name: 'unlockBlock', type: 'uint256' },
    ],
  },
  {
    type: 'function',
    name: 'getWithdrawDelayBlocks',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const;

export const REFERENCE_APP_ABI = [
  {
    type: 'function',
    name: 'run',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'input', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'ping',
    stateMutability: 'pure',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'error',
    name: 'ZeroInput',
    inputs: [],
  },
] as const;

/** Encodes a `willPay(PaymentContext)` call matching Atlantic selector `0x1e0cf379`. */
export function encodeWillPayCall(ctx: PaymentContext): Hex {
  return encodeFunctionData({
    abi: WILL_PAY_ABI,
    functionName: 'willPay',
    args: [ctx],
  });
}

/** Encodes `ChallengeSponsor.checkPayment(PaymentContext)` calldata. */
export function encodeCheckPaymentCall(ctx: PaymentContext): Hex {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_ABI,
    functionName: 'checkPayment',
    args: [ctx],
  });
}

/** Encodes `ChallengeSponsor.remainingBudgetWei(address)` calldata (`0x41c354d9`). */
export function encodeRemainingBudgetCall(account: Address): Hex {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_ABI,
    functionName: 'remainingBudgetWei',
    args: [account],
  });
}

/** Decodes `ChallengeSponsor.remainingBudgetWei(address)` return bytes. */
export function decodeRemainingBudgetResult(returnData: Hex): bigint | null {
  if (!returnData || !/^0x[0-9a-fA-F]{64}$/.test(returnData)) {
    return null;
  }
  try {
    return decodeFunctionResult({
      abi: CHALLENGE_SPONSOR_ABI,
      functionName: 'remainingBudgetWei',
      data: returnData,
    });
  } catch {
    return null;
  }
}

/** Encodes `ReferenceApp.run(uint256)` calldata (selector `0xa444f5e9`). */
export function encodeReferenceAppRun(input: bigint): Hex {
  return encodeFunctionData({
    abi: REFERENCE_APP_ABI,
    functionName: 'run',
    args: [input],
  });
}

/** Decodes `ChallengeSponsor.checkPayment(ctx)` return bytes `(Decision, remainingWei)`. */
export function decodeChallengeDecision(
  returnData: Hex,
): DecodedChallengeDecision | null {
  if (!returnData || !/^0x[0-9a-fA-F]{128,}$/.test(returnData)) {
    return null;
  }

  try {
    const [decisionRaw, remainingWei] = decodeFunctionResult({
      abi: CHALLENGE_SPONSOR_ABI,
      functionName: 'checkPayment',
      data: returnData,
    });
    const decisionCode = Number(decisionRaw);
    if (
      !Number.isInteger(decisionCode) ||
      decisionCode < 0 ||
      decisionCode >= CHALLENGE_DECISION_LABELS.length
    ) {
      return null;
    }
    return {
      decisionCode,
      decision: CHALLENGE_DECISION_LABELS[decisionCode]!,
      remainingWei,
    };
  } catch {
    return null;
  }
}

/** Decodes `willPay(PaymentContext)` calldata back into an 8-field `PaymentContext`. */
export function decodeWillPayCall(data: Hex): PaymentContext {
  const decoded = decodeFunctionData({
    abi: WILL_PAY_ABI,
    data,
  });

  if (decoded.functionName !== 'willPay' || !decoded.args?.[0]) {
    throw new Error(`Unexpected function decoded: ${decoded.functionName}`);
  }

  const raw = decoded.args[0];
  return {
    chainId: raw.chainId,
    sender: raw.sender,
    nonce: raw.nonce,
    gasLimit: raw.gasLimit,
    maxFeePerGas: raw.maxFeePerGas,
    maxPriorityFeePerGas: raw.maxPriorityFeePerGas,
    calls: raw.calls.map((call) => ({
      to: call.to,
      value: call.value,
      data: call.data,
    })),
    payerData: raw.payerData,
  };
}

/** Decodes a `TargetedSponsor` settlement log, returning `null` for unrelated or malformed logs. */
export function decodeTargetedSponsorLog(log: {
  address: Address;
  topics: Hex[];
  data: Hex;
}): TargetedSponsorLogEvent | null {
  const topic0 = log.topics[0]?.toLowerCase();
  if (
    topic0 !== PHAROS_ATLANTIC.targetedSponsorLogTopic0.toLowerCase() ||
    log.topics.length < 3
  ) {
    return null;
  }

  try {
    const [sender] = decodeAbiParameters(
      [{ type: 'address' }],
      log.topics[1],
    );
    const [target] = decodeAbiParameters(
      [{ type: 'address' }],
      log.topics[2],
    );
    const [feeOrFlag, gasLimit] = decodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      log.data,
    );

    return {
      sponsor: getAddress(log.address),
      sender: getAddress(sender),
      target: getAddress(target),
      feeOrFlag,
      gasLimit,
    };
  } catch {
    return null;
  }
}

/** Decodes a `ChallengeSponsor` `QuotaReserved(address,uint64,uint256,uint256)` event log. */
export function decodeQuotaReservedLog(log: {
  address: Address;
  topics: Hex[];
  data: Hex;
}): QuotaReservedLogEvent | null {
  const topic0 = log.topics[0]?.toLowerCase();
  if (
    topic0 !== PHAROS_ATLANTIC.quotaReservedLogTopic0.toLowerCase() ||
    log.topics.length < 3
  ) {
    return null;
  }

  try {
    const [sender] = decodeAbiParameters(
      [{ type: 'address' }],
      log.topics[1],
    );
    const [nonce] = decodeAbiParameters(
      [{ type: 'uint64' }],
      log.topics[2],
    );
    const [reservedWei, remainingWei] = decodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      log.data,
    );

    return {
      sponsor: getAddress(log.address),
      sender: getAddress(sender),
      nonce,
      reservedWei,
      remainingWei,
    };
  } catch {
    return null;
  }
}
