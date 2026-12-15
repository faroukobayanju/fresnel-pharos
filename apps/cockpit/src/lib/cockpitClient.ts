import {
  PHAROS_ATLANTIC,
  assertNoSecrets,
  encodeWillPayCall,
  generateSubmissionProofMarkdown,
  isSafeHttpUrl,
  type Address,
  type BalanceDelta,
  type BoundaryRecord,
  type ConcurrencyRaceResult,
  type EvidenceSource,
  type FeeAttributionReport,
  type FeePayerClass,
  type GuardPolicy,
  type GuardVerdict,
  type Hex,
  type PaymentContext,
  type PreflightCheck,
  type QuotaReservedLogEvent,
  type QuotaRisk,
  type RaceEntry,
  type SubmissionProofBundle,
  type TargetedSponsorLogEvent,
} from '@pharos-flightcheck/sdk';
import {
  DEFAULT_POLICY_DRAFT,
  DEFAULT_REFERENCE_SENDER,
} from '@/data/verifiedRun';
import { serializeJsonSafe } from './validation';

export type CockpitMode = 'instant-audit' | 'live-fire';
export type GuardMode = 'enforce' | 'bypass';

export interface SerializedPoolAccountState {
  address: Address;
  balanceWei: string;
  hasCode: boolean;
}

export interface SerializedChallengeSponsorPoolState
  extends SerializedPoolAccountState {
  lockedBalanceWei?: string;
  maxGasPriceWei?: string;
  pendingWithdrawalAmountWei?: string;
  paused?: boolean;
}

export interface SerializedSponsorPoolSnapshot {
  blockNumber: string;
  rpcUrl: string;
  faucetSponsor: SerializedPoolAccountState;
  targetedSponsor: SerializedPoolAccountState;
  sponsorVault: SerializedPoolAccountState;
  challengeSponsor?: SerializedChallengeSponsorPoolState;
}

export interface SerializedBalanceDelta {
  address: Address;
  beforeWei: string | null;
  afterWei: string | null;
  deltaWei: string | null;
}

export interface SerializedTargetedSponsorLogEvent {
  sponsor: Address;
  sender: Address;
  target: Address;
  feeOrFlag: string;
  gasLimit: string;
}

export interface SerializedQuotaReservedLogEvent {
  sponsor: Address;
  sender: Address;
  nonce: string;
  reservedWei: string;
  remainingWei: string;
}

export interface SerializedPaymentContext {
  chainId: string;
  sender: Address;
  nonce: string;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  calls: Array<{
    to: Address;
    value: string;
    data: Hex;
  }>;
  payerData: Hex;
}

export interface SerializedFeeAttributionReport {
  txHash: Hex;
  explorerUrl: string;
  blockNumber: string | null;
  transactionIndex: number | null;
  txType: string;
  status: 'success' | 'reverted' | 'pending';
  from: Address | null;
  to: Address | null;
  sponsor: Address | null;
  target: Address | null;
  gasUsed: string;
  effectiveGasPrice: string;
  totalFeeWei: string;
  senderBalance: SerializedBalanceDelta;
  sponsorBalance?: SerializedBalanceDelta;
  senderDeltaWei: string | null;
  sponsorDeltaMatchesFee: boolean | null;
  quotaDrainedOnRevert: boolean;
  feePayerClass: FeePayerClass;
  evidenceSource: EvidenceSource;
  decodedLog: SerializedTargetedSponsorLogEvent | null;
  decodedQuotaReserved?: SerializedQuotaReservedLogEvent | null;
  decodedWillPay: SerializedPaymentContext | null;
  narrative: string;
}

export interface SerializedGuardVerdict {
  verdict: 'ALLOW' | 'BLOCK' | 'WARN';
  safeToBroadcast: boolean;
  estimatedQuotaRisk: QuotaRisk;
  checks: PreflightCheck[];
  estimatedGas?: string;
  summary: string;
}

export interface EditablePaymentContextDraft {
  sponsor: string;
  chainId: string;
  sender: string;
  nonce: string;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  callTo: string;
  callValue: string;
  callData: string;
  payerData: string;
}

export interface EditablePolicyDraft {
  allowNonZeroValue: boolean;
  requireActivatedSender: boolean;
  allowUnverifiedPayerData: boolean;
  maxGasLimit: string;
  maxGasInflationRatio: string;
}

export function formatGroupedInteger(
  raw: string | number | bigint | null | undefined,
): string {
  if (raw === null || raw === undefined) {
    return '—';
  }
  const str = typeof raw === 'bigint' ? raw.toString() : String(raw).trim();
  if (!/^-?\d+$/.test(str)) {
    return str || '—';
  }
  const negative = str.startsWith('-');
  const digits = negative ? str.slice(1) : str;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative ? `-${grouped}` : grouped;
}

const WEI_PER_PROS = 1_000_000_000_000_000_000n;

export function formatWeiToProsDisplay(
  wei: string | bigint | null | undefined,
  maxFractionDigits = 6,
): string {
  if (wei === null || wei === undefined) {
    return '—';
  }
  try {
    const value = typeof wei === 'bigint' ? wei : BigInt(wei);
    if (value === 0n) {
      return '0 PROS';
    }
    const negative = value < 0n;
    const abs = negative ? -value : value;
    const whole = abs / WEI_PER_PROS;
    const fracFull = (abs % WEI_PER_PROS).toString().padStart(18, '0');
    const trimmedFrac = fracFull.slice(0, maxFractionDigits).replace(/0+$/, '');
    if (whole === 0n && trimmedFrac.length === 0) {
      const tinyLimit = `0.${'0'.repeat(Math.max(0, maxFractionDigits - 1))}1`;
      return `${negative ? '-' : '<'}${tinyLimit} PROS`;
    }
    const groupedWhole = formatGroupedInteger(whole);
    const sign = negative ? '-' : '';
    return trimmedFrac.length > 0
      ? `${sign}${groupedWhole}.${trimmedFrac} PROS`
      : `${sign}${groupedWhole} PROS`;
  } catch {
    return '—';
  }
}

export function formatWeiToPhrsDisplay(
  wei: string | bigint | null | undefined,
  maxFractionDigits = 6,
): string {
  return formatWeiToProsDisplay(wei, maxFractionDigits);
}

export function formatSignedWei(wei: string | bigint | null | undefined): string {
  if (wei === null || wei === undefined) {
    return 'null (unmeasured)';
  }
  try {
    const value = typeof wei === 'bigint' ? wei : BigInt(wei);
    if (value > 0n) {
      return `+${formatGroupedInteger(value)} wei`;
    }
    return `${formatGroupedInteger(value)} wei`;
  } catch {
    return 'null';
  }
}

export function truncateHex(
  hex: string | null | undefined,
  head = 8,
  tail = 6,
): string {
  if (!hex) {
    return '—';
  }
  if (hex.length <= head + tail + 3) {
    return hex;
  }
  return `${hex.slice(0, head)}...${hex.slice(-tail)}`;
}

export function contextToEditableDraft(
  sponsor: Address,
  ctx: PaymentContext,
  policy?: GuardPolicy,
): {
  draft: EditablePaymentContextDraft;
  policyDraft: EditablePolicyDraft;
} {
  const firstCall = ctx.calls[0] ?? {
    to: PHAROS_ATLANTIC.contracts.referenceApp,
    value: 0n,
    data: '0x' as Hex,
  };
  return {
    draft: {
      sponsor,
      chainId: ctx.chainId.toString(),
      sender: ctx.sender,
      nonce: ctx.nonce.toString(),
      gasLimit: ctx.gasLimit.toString(),
      maxFeePerGas: ctx.maxFeePerGas.toString(),
      maxPriorityFeePerGas: ctx.maxPriorityFeePerGas.toString(),
      callTo: firstCall.to,
      callValue: firstCall.value.toString(),
      callData: firstCall.data,
      payerData: ctx.payerData,
    },
    policyDraft: {
      allowNonZeroValue:
        policy?.allowNonZeroValue ?? DEFAULT_POLICY_DRAFT.allowNonZeroValue,
      requireActivatedSender:
        policy?.requireActivatedSender ??
        DEFAULT_POLICY_DRAFT.requireActivatedSender,
      allowUnverifiedPayerData:
        policy?.allowUnverifiedPayerData ??
        DEFAULT_POLICY_DRAFT.allowUnverifiedPayerData,
      maxGasLimit: (
        policy?.maxGasLimit ?? BigInt(DEFAULT_POLICY_DRAFT.maxGasLimit)
      ).toString(),
      maxGasInflationRatio: String(
        policy?.maxGasInflationRatio ?? DEFAULT_POLICY_DRAFT.maxGasInflationRatio,
      ),
    },
  };
}

export function tryEncodeWillPayFromDraft(
  draft: EditablePaymentContextDraft,
): { ok: true; calldata: Hex; ctx: PaymentContext } | { ok: false; error: string } {
  try {
    const chainId = BigInt(draft.chainId.trim());
    const nonce = BigInt(draft.nonce.trim());
    const gasLimit = BigInt(draft.gasLimit.trim());
    const maxFeePerGas = BigInt(draft.maxFeePerGas.trim());
    const maxPriorityFeePerGas = BigInt(draft.maxPriorityFeePerGas.trim());
    const callValue = BigInt(draft.callValue.trim());

    if (
      chainId < 0n ||
      nonce < 0n ||
      gasLimit < 0n ||
      maxFeePerGas < 0n ||
      maxPriorityFeePerGas < 0n ||
      callValue < 0n
    ) {
      return { ok: false, error: 'Integer fields must be non-negative.' };
    }

    const sender = draft.sender.trim() as Address;
    const callTo = draft.callTo.trim() as Address;
    const callData = draft.callData.trim() as Hex;
    const payerData = draft.payerData.trim() as Hex;

    if (!/^0x[0-9a-fA-F]{40}$/.test(sender)) {
      return { ok: false, error: 'ctx.sender must be a 42-char 0x address.' };
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(callTo)) {
      return { ok: false, error: 'ctx.calls[0].to must be a 42-char 0x address.' };
    }
    if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(callData)) {
      return { ok: false, error: 'ctx.calls[0].data must be even-length hex.' };
    }
    if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(payerData)) {
      return { ok: false, error: 'ctx.payerData must be even-length hex.' };
    }

    const ctx: PaymentContext = {
      chainId,
      sender,
      nonce,
      gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
      calls: [{ to: callTo, value: callValue, data: callData }],
      payerData,
    };

    const calldata = encodeWillPayCall(ctx);
    return { ok: true, calldata, ctx };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : 'Unable to ABI-encode willPay(ctx).',
    };
  }
}

export function validatePolicyDraft(
  policyDraft: EditablePolicyDraft,
):
  | { ok: true; maxGasLimit: string; maxGasInflationRatio: number }
  | { ok: false; error: string } {
  const maxGasTrimmed = policyDraft.maxGasLimit.trim();
  if (!/^\d+$/.test(maxGasTrimmed)) {
    return {
      ok: false,
      error: 'Policy maxGasLimit must be a non-negative base-10 integer.',
    };
  }
  const ratioRaw = policyDraft.maxGasInflationRatio.trim();
  const ratioNum = Number(ratioRaw);
  if (!ratioRaw || !Number.isFinite(ratioNum) || ratioNum <= 0) {
    return {
      ok: false,
      error: 'Policy maxGasInflationRatio must be a positive finite number.',
    };
  }
  return {
    ok: true,
    maxGasLimit: maxGasTrimmed,
    maxGasInflationRatio: ratioNum,
  };
}

export function buildPreflightRequestPayload(
  draft: EditablePaymentContextDraft,
  policyDraft: EditablePolicyDraft,
): Record<string, unknown> {
  const policyValidation = validatePolicyDraft(policyDraft);
  if (!policyValidation.ok) {
    throw new Error(policyValidation.error);
  }

  return serializeJsonSafe({
    sponsor: draft.sponsor.trim(),
    ctx: {
      chainId: draft.chainId.trim(),
      sender: draft.sender.trim(),
      nonce: draft.nonce.trim(),
      gasLimit: draft.gasLimit.trim(),
      maxFeePerGas: draft.maxFeePerGas.trim(),
      maxPriorityFeePerGas: draft.maxPriorityFeePerGas.trim(),
      calls: [
        {
          to: draft.callTo.trim(),
          value: draft.callValue.trim(),
          data: draft.callData.trim(),
        },
      ],
      payerData: draft.payerData.trim(),
    },
    policy: {
      allowNonZeroValue: policyDraft.allowNonZeroValue,
      requireActivatedSender: policyDraft.requireActivatedSender,
      allowUnverifiedPayerData: policyDraft.allowUnverifiedPayerData,
      maxGasLimit: policyValidation.maxGasLimit,
      maxGasInflationRatio: policyValidation.maxGasInflationRatio,
    },
  }) as Record<string, unknown>;
}

function asBigInt(value: unknown, fallback = 0n): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return fallback;
}

function asNullableBigInt(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return null;
}

function hydrateBalanceDelta(raw: unknown): BalanceDelta {
  const rec = (raw ?? {}) as Record<string, unknown>;
  return {
    address: String(rec.address ?? '0x0000000000000000000000000000000000000000') as Address,
    beforeWei: asNullableBigInt(rec.beforeWei),
    afterWei: asNullableBigInt(rec.afterWei),
    deltaWei: asNullableBigInt(rec.deltaWei),
  };
}

function hydrateTargetedSponsorLog(raw: unknown): TargetedSponsorLogEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    sponsor: String(rec.sponsor) as Address,
    sender: String(rec.sender) as Address,
    target: String(rec.target) as Address,
    feeOrFlag: asBigInt(rec.feeOrFlag),
    gasLimit: asBigInt(rec.gasLimit),
  };
}

function hydrateQuotaReservedLog(raw: unknown): QuotaReservedLogEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    sponsor: String(rec.sponsor) as Address,
    sender: String(rec.sender) as Address,
    nonce: asBigInt(rec.nonce),
    reservedWei: asBigInt(rec.reservedWei),
    remainingWei: asBigInt(rec.remainingWei),
  };
}

function hydratePaymentContext(raw: unknown): PaymentContext | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const callsRaw = Array.isArray(rec.calls) ? rec.calls : [];
  return {
    chainId: asBigInt(rec.chainId),
    sender: String(rec.sender) as Address,
    nonce: asBigInt(rec.nonce),
    gasLimit: asBigInt(rec.gasLimit),
    maxFeePerGas: asBigInt(rec.maxFeePerGas),
    maxPriorityFeePerGas: asBigInt(rec.maxPriorityFeePerGas),
    calls: callsRaw.map((c) => {
      const item = (c ?? {}) as Record<string, unknown>;
      return {
        to: String(item.to) as Address,
        value: asBigInt(item.value),
        data: String(item.data ?? '0x') as Hex,
      };
    }),
    payerData: String(rec.payerData ?? '0x') as Hex,
  };
}

export function hydrateSerializedReport(
  report: SerializedFeeAttributionReport,
): FeeAttributionReport {
  return {
    txHash: report.txHash,
    explorerUrl: report.explorerUrl,
    blockNumber: asNullableBigInt(report.blockNumber),
    transactionIndex: report.transactionIndex,
    txType: report.txType,
    status: report.status,
    from: report.from,
    to: report.to,
    sponsor: report.sponsor,
    target: report.target,
    gasUsed: asBigInt(report.gasUsed),
    effectiveGasPrice: asBigInt(report.effectiveGasPrice),
    totalFeeWei: asBigInt(report.totalFeeWei),
    senderBalance: hydrateBalanceDelta(report.senderBalance),
    ...(report.sponsorBalance
      ? { sponsorBalance: hydrateBalanceDelta(report.sponsorBalance) }
      : {}),
    senderDeltaWei: asNullableBigInt(report.senderDeltaWei),
    sponsorDeltaMatchesFee: report.sponsorDeltaMatchesFee,
    quotaDrainedOnRevert: report.quotaDrainedOnRevert,
    feePayerClass: report.feePayerClass,
    evidenceSource: report.evidenceSource,
    decodedLog: hydrateTargetedSponsorLog(report.decodedLog),
    decodedQuotaReserved: hydrateQuotaReservedLog(report.decodedQuotaReserved),
    decodedWillPay: hydratePaymentContext(report.decodedWillPay),
    narrative: report.narrative,
  };
}

export function hydrateSerializedVerdict(
  verdict: SerializedGuardVerdict,
): GuardVerdict {
  return {
    verdict: verdict.verdict,
    safeToBroadcast: verdict.safeToBroadcast,
    estimatedQuotaRisk: verdict.estimatedQuotaRisk,
    checks: verdict.checks,
    ...(verdict.estimatedGas !== undefined
      ? { estimatedGas: asBigInt(verdict.estimatedGas) }
      : {}),
    summary: verdict.summary,
  };
}

const MAX_IMPORT_JSON_BYTES = 1_048_576;
const TX_HASH_STRICT_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_STRICT_RE = /^0x[0-9a-fA-F]{40}$/;
const VALID_VERDICTS = new Set(['ALLOW', 'BLOCK', 'WARN']);
const VALID_SEVERITIES = new Set(['PASS', 'WARN', 'BLOCK']);
const VALID_QUOTA_RISKS = new Set([
  'NONE',
  'SPONSOR_REVERT_DRAIN',
  'SENDER_REJECTION_FEE',
  'GAS_LOCKUP',
]);
const VALID_TX_STATUSES = new Set(['success', 'reverted', 'pending']);
const VALID_RACE_STATUSES = new Set(['success', 'reverted', 'rejected', 'pending']);
const VALID_FEE_PAYER_CLASSES = new Set([
  'SPONSOR_PAID_SUCCESS',
  'SPONSOR_PAID_REVERT_DRAIN',
  'SENDER_PAID_DIRECT_OR_REJECTED',
  'INCONCLUSIVE_LOGS_ONLY',
]);
const VALID_EVIDENCE_SOURCES = new Set([
  'live-snapshot',
  'archive-state',
  'receipt-logs-only',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isIntegerLike(value: unknown): boolean {
  if (typeof value === 'bigint') return true;
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (typeof value === 'string') return /^-?\d+$/.test(value.trim());
  return false;
}

function validateAndHydrateVerdict(
  raw: unknown,
  pathLabel: string,
): { ok: true; value: GuardVerdict } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${pathLabel} must be an object.` };
  }
  if (typeof raw.verdict !== 'string' || !VALID_VERDICTS.has(raw.verdict)) {
    return { ok: false, error: `${pathLabel}.verdict must be ALLOW, BLOCK, or WARN.` };
  }
  if (typeof raw.safeToBroadcast !== 'boolean') {
    return { ok: false, error: `${pathLabel}.safeToBroadcast must be a boolean.` };
  }
  if (
    typeof raw.estimatedQuotaRisk !== 'string' ||
    !VALID_QUOTA_RISKS.has(raw.estimatedQuotaRisk)
  ) {
    return { ok: false, error: `${pathLabel}.estimatedQuotaRisk is invalid.` };
  }
  if (typeof raw.summary !== 'string') {
    return { ok: false, error: `${pathLabel}.summary must be a string.` };
  }
  if (!Array.isArray(raw.checks)) {
    return { ok: false, error: `${pathLabel}.checks must be an array.` };
  }
  if (raw.estimatedGas !== undefined && !isIntegerLike(raw.estimatedGas)) {
    return { ok: false, error: `${pathLabel}.estimatedGas must be an integer.` };
  }

  const checks: PreflightCheck[] = [];
  for (let i = 0; i < raw.checks.length; i++) {
    const item = raw.checks[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `${pathLabel}.checks[${i}] must be an object.` };
    }
    if (
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.severity !== 'string' ||
      !VALID_SEVERITIES.has(item.severity) ||
      typeof item.passed !== 'boolean' ||
      typeof item.message !== 'string'
    ) {
      return { ok: false, error: `${pathLabel}.checks[${i}] is malformed.` };
    }
    if (item.remediation !== undefined && typeof item.remediation !== 'string') {
      return { ok: false, error: `${pathLabel}.checks[${i}].remediation must be a string.` };
    }
    if (item.details !== undefined && !isPlainObject(item.details)) {
      return { ok: false, error: `${pathLabel}.checks[${i}].details must be an object.` };
    }
    checks.push({
      id: item.id,
      name: item.name,
      severity: item.severity as PreflightCheck['severity'],
      passed: item.passed,
      message: item.message,
      ...(item.remediation !== undefined ? { remediation: item.remediation } : {}),
      ...(item.details !== undefined ? { details: item.details } : {}),
    });
  }

  return {
    ok: true,
    value: {
      verdict: raw.verdict as GuardVerdict['verdict'],
      safeToBroadcast: raw.safeToBroadcast,
      estimatedQuotaRisk: raw.estimatedQuotaRisk as QuotaRisk,
      checks,
      ...(raw.estimatedGas !== undefined
        ? { estimatedGas: asBigInt(raw.estimatedGas) }
        : {}),
      summary: raw.summary,
    },
  };
}

function validateAndHydrateBalanceDelta(
  raw: unknown,
  pathLabel: string,
): { ok: true; value: BalanceDelta } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${pathLabel} must be an object.` };
  }
  if (typeof raw.address !== 'string' || !ADDRESS_STRICT_RE.test(raw.address)) {
    return { ok: false, error: `${pathLabel}.address must be a valid hex address.` };
  }
  for (const field of ['beforeWei', 'afterWei', 'deltaWei'] as const) {
    const v = raw[field];
    if (v !== null && v !== undefined && !isIntegerLike(v)) {
      return { ok: false, error: `${pathLabel}.${field} must be null or an integer.` };
    }
  }
  return {
    ok: true,
    value: {
      address: raw.address as Address,
      beforeWei: asNullableBigInt(raw.beforeWei),
      afterWei: asNullableBigInt(raw.afterWei),
      deltaWei: asNullableBigInt(raw.deltaWei),
    },
  };
}

function validateAndHydrateAttribution(
  raw: unknown,
  pathLabel: string,
): { ok: true; value: FeeAttributionReport } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${pathLabel} must be an object.` };
  }
  if (typeof raw.txHash !== 'string' || !TX_HASH_STRICT_RE.test(raw.txHash)) {
    return { ok: false, error: `${pathLabel}.txHash must be a valid 32-byte hex hash.` };
  }
  if (typeof raw.explorerUrl !== 'string' || !isSafeHttpUrl(raw.explorerUrl)) {
    return { ok: false, error: `${pathLabel}.explorerUrl must be an http:// or https:// URL.` };
  }
  if (
    raw.blockNumber !== null &&
    raw.blockNumber !== undefined &&
    !isIntegerLike(raw.blockNumber)
  ) {
    return { ok: false, error: `${pathLabel}.blockNumber must be null or an integer.` };
  }
  if (
    raw.transactionIndex !== null &&
    raw.transactionIndex !== undefined &&
    typeof raw.transactionIndex !== 'number'
  ) {
    return { ok: false, error: `${pathLabel}.transactionIndex must be null or a number.` };
  }
  if (typeof raw.txType !== 'string') {
    return { ok: false, error: `${pathLabel}.txType must be a string.` };
  }
  if (typeof raw.status !== 'string' || !VALID_TX_STATUSES.has(raw.status)) {
    return { ok: false, error: `${pathLabel}.status is invalid.` };
  }
  for (const addrKey of ['from', 'to', 'sponsor', 'target'] as const) {
    const val = raw[addrKey];
    if (
      val !== null &&
      val !== undefined &&
      (typeof val !== 'string' || !ADDRESS_STRICT_RE.test(val))
    ) {
      return { ok: false, error: `${pathLabel}.${addrKey} must be null or a hex address.` };
    }
  }
  if (
    !isIntegerLike(raw.gasUsed) ||
    !isIntegerLike(raw.effectiveGasPrice) ||
    !isIntegerLike(raw.totalFeeWei)
  ) {
    return { ok: false, error: `${pathLabel} gas/fee integers are invalid.` };
  }
  const senderBalanceRes = validateAndHydrateBalanceDelta(
    raw.senderBalance,
    `${pathLabel}.senderBalance`,
  );
  if (!senderBalanceRes.ok) {
    return senderBalanceRes;
  }
  let sponsorBalance: BalanceDelta | undefined;
  if (raw.sponsorBalance !== undefined) {
    const sponsorBalanceRes = validateAndHydrateBalanceDelta(
      raw.sponsorBalance,
      `${pathLabel}.sponsorBalance`,
    );
    if (!sponsorBalanceRes.ok) {
      return sponsorBalanceRes;
    }
    sponsorBalance = sponsorBalanceRes.value;
  }
  if (
    raw.senderDeltaWei !== null &&
    raw.senderDeltaWei !== undefined &&
    !isIntegerLike(raw.senderDeltaWei)
  ) {
    return { ok: false, error: `${pathLabel}.senderDeltaWei is invalid.` };
  }
  if (
    raw.sponsorDeltaMatchesFee !== null &&
    raw.sponsorDeltaMatchesFee !== undefined &&
    typeof raw.sponsorDeltaMatchesFee !== 'boolean'
  ) {
    return { ok: false, error: `${pathLabel}.sponsorDeltaMatchesFee must be null or boolean.` };
  }
  if (typeof raw.quotaDrainedOnRevert !== 'boolean') {
    return { ok: false, error: `${pathLabel}.quotaDrainedOnRevert must be boolean.` };
  }
  if (
    typeof raw.feePayerClass !== 'string' ||
    !VALID_FEE_PAYER_CLASSES.has(raw.feePayerClass)
  ) {
    return { ok: false, error: `${pathLabel}.feePayerClass is invalid.` };
  }
  if (
    typeof raw.evidenceSource !== 'string' ||
    !VALID_EVIDENCE_SOURCES.has(raw.evidenceSource)
  ) {
    return { ok: false, error: `${pathLabel}.evidenceSource is invalid.` };
  }
  if (typeof raw.narrative !== 'string') {
    return { ok: false, error: `${pathLabel}.narrative must be a string.` };
  }

  let decodedLog: TargetedSponsorLogEvent | null = null;
  if (raw.decodedLog !== null && raw.decodedLog !== undefined) {
    if (!isPlainObject(raw.decodedLog)) {
      return { ok: false, error: `${pathLabel}.decodedLog must be null or an object.` };
    }
    if (
      typeof raw.decodedLog.sponsor !== 'string' ||
      !ADDRESS_STRICT_RE.test(raw.decodedLog.sponsor) ||
      typeof raw.decodedLog.sender !== 'string' ||
      !ADDRESS_STRICT_RE.test(raw.decodedLog.sender) ||
      typeof raw.decodedLog.target !== 'string' ||
      !ADDRESS_STRICT_RE.test(raw.decodedLog.target) ||
      !isIntegerLike(raw.decodedLog.feeOrFlag) ||
      !isIntegerLike(raw.decodedLog.gasLimit)
    ) {
      return { ok: false, error: `${pathLabel}.decodedLog is malformed.` };
    }
    decodedLog = {
      sponsor: raw.decodedLog.sponsor as Address,
      sender: raw.decodedLog.sender as Address,
      target: raw.decodedLog.target as Address,
      feeOrFlag: asBigInt(raw.decodedLog.feeOrFlag),
      gasLimit: asBigInt(raw.decodedLog.gasLimit),
    };
  }

  let decodedQuotaReserved: QuotaReservedLogEvent | null = null;
  if (raw.decodedQuotaReserved !== null && raw.decodedQuotaReserved !== undefined) {
    if (!isPlainObject(raw.decodedQuotaReserved)) {
      return { ok: false, error: `${pathLabel}.decodedQuotaReserved must be null or an object.` };
    }
    if (
      typeof raw.decodedQuotaReserved.sponsor !== 'string' ||
      !ADDRESS_STRICT_RE.test(raw.decodedQuotaReserved.sponsor) ||
      typeof raw.decodedQuotaReserved.sender !== 'string' ||
      !ADDRESS_STRICT_RE.test(raw.decodedQuotaReserved.sender) ||
      !isIntegerLike(raw.decodedQuotaReserved.nonce) ||
      !isIntegerLike(raw.decodedQuotaReserved.reservedWei) ||
      !isIntegerLike(raw.decodedQuotaReserved.remainingWei)
    ) {
      return { ok: false, error: `${pathLabel}.decodedQuotaReserved is malformed.` };
    }
    decodedQuotaReserved = {
      sponsor: raw.decodedQuotaReserved.sponsor as Address,
      sender: raw.decodedQuotaReserved.sender as Address,
      nonce: asBigInt(raw.decodedQuotaReserved.nonce),
      reservedWei: asBigInt(raw.decodedQuotaReserved.reservedWei),
      remainingWei: asBigInt(raw.decodedQuotaReserved.remainingWei),
    };
  }

  let decodedWillPay: PaymentContext | null = null;
  if (raw.decodedWillPay !== null && raw.decodedWillPay !== undefined) {
    if (!isPlainObject(raw.decodedWillPay)) {
      return { ok: false, error: `${pathLabel}.decodedWillPay must be null or an object.` };
    }
    const wp = raw.decodedWillPay;
    if (
      !isIntegerLike(wp.chainId) ||
      typeof wp.sender !== 'string' ||
      !ADDRESS_STRICT_RE.test(wp.sender) ||
      !isIntegerLike(wp.nonce) ||
      !isIntegerLike(wp.gasLimit) ||
      !isIntegerLike(wp.maxFeePerGas) ||
      !isIntegerLike(wp.maxPriorityFeePerGas) ||
      typeof wp.payerData !== 'string' ||
      !Array.isArray(wp.calls)
    ) {
      return { ok: false, error: `${pathLabel}.decodedWillPay is malformed.` };
    }
    const calls: PaymentContext['calls'] = [];
    for (let i = 0; i < wp.calls.length; i++) {
      const c = wp.calls[i];
      if (
        !isPlainObject(c) ||
        typeof c.to !== 'string' ||
        !ADDRESS_STRICT_RE.test(c.to) ||
        !isIntegerLike(c.value) ||
        typeof c.data !== 'string'
      ) {
        return { ok: false, error: `${pathLabel}.decodedWillPay.calls[${i}] is malformed.` };
      }
      calls.push({
        to: c.to as Address,
        value: asBigInt(c.value),
        data: c.data as Hex,
      });
    }
    decodedWillPay = {
      chainId: asBigInt(wp.chainId),
      sender: wp.sender as Address,
      nonce: asBigInt(wp.nonce),
      gasLimit: asBigInt(wp.gasLimit),
      maxFeePerGas: asBigInt(wp.maxFeePerGas),
      maxPriorityFeePerGas: asBigInt(wp.maxPriorityFeePerGas),
      calls,
      payerData: wp.payerData as Hex,
    };
  }

  return {
    ok: true,
    value: {
      txHash: raw.txHash as Hex,
      explorerUrl: raw.explorerUrl,
      blockNumber: asNullableBigInt(raw.blockNumber),
      transactionIndex:
        raw.transactionIndex === undefined ? null : (raw.transactionIndex as number | null),
      txType: raw.txType,
      status: raw.status as FeeAttributionReport['status'],
      from: (raw.from ?? null) as Address | null,
      to: (raw.to ?? null) as Address | null,
      sponsor: (raw.sponsor ?? null) as Address | null,
      target: (raw.target ?? null) as Address | null,
      gasUsed: asBigInt(raw.gasUsed),
      effectiveGasPrice: asBigInt(raw.effectiveGasPrice),
      totalFeeWei: asBigInt(raw.totalFeeWei),
      senderBalance: senderBalanceRes.value,
      ...(sponsorBalance ? { sponsorBalance } : {}),
      senderDeltaWei: asNullableBigInt(raw.senderDeltaWei),
      sponsorDeltaMatchesFee:
        raw.sponsorDeltaMatchesFee === undefined
          ? null
          : (raw.sponsorDeltaMatchesFee as boolean | null),
      quotaDrainedOnRevert: raw.quotaDrainedOnRevert,
      feePayerClass: raw.feePayerClass as FeePayerClass,
      evidenceSource: raw.evidenceSource as EvidenceSource,
      decodedLog,
      decodedQuotaReserved,
      decodedWillPay,
      narrative: raw.narrative,
    },
  };
}

function validateAndHydrateBoundaryRecord(
  raw: unknown,
  pathLabel: string,
): { ok: true; value: BoundaryRecord } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${pathLabel} must be an object.` };
  }
  if (typeof raw.boundary !== 'string' || raw.boundary.trim() === '') {
    return { ok: false, error: `${pathLabel}.boundary must be a non-empty string.` };
  }
  if (typeof raw.title !== 'string') {
    return { ok: false, error: `${pathLabel}.title must be a string.` };
  }
  if (typeof raw.passed !== 'boolean') {
    return { ok: false, error: `${pathLabel}.passed must be a boolean.` };
  }
  if (raw.notes !== undefined && typeof raw.notes !== 'string') {
    return { ok: false, error: `${pathLabel}.notes must be a string.` };
  }
  if (
    raw.txHash !== undefined &&
    (typeof raw.txHash !== 'string' || !TX_HASH_STRICT_RE.test(raw.txHash))
  ) {
    return { ok: false, error: `${pathLabel}.txHash must be a valid 32-byte hex hash.` };
  }
  if (
    raw.explorerUrl !== undefined &&
    (typeof raw.explorerUrl !== 'string' || !isSafeHttpUrl(raw.explorerUrl))
  ) {
    return { ok: false, error: `${pathLabel}.explorerUrl must be an http:// or https:// URL.` };
  }

  let verdict: GuardVerdict | undefined;
  if (raw.verdict !== undefined) {
    const verdictRes = validateAndHydrateVerdict(
      raw.verdict,
      `${pathLabel}.verdict`,
    );
    if (!verdictRes.ok) {
      return verdictRes;
    }
    verdict = verdictRes.value;
  }

  let attribution: FeeAttributionReport | undefined;
  if (raw.attribution !== undefined) {
    const attrRes = validateAndHydrateAttribution(
      raw.attribution,
      `${pathLabel}.attribution`,
    );
    if (!attrRes.ok) {
      return attrRes;
    }
    attribution = attrRes.value;
  }

  return {
    ok: true,
    value: {
      boundary: raw.boundary,
      title: raw.title,
      passed: raw.passed,
      ...(typeof raw.txHash === 'string' ? { txHash: raw.txHash as Hex } : {}),
      ...(typeof raw.explorerUrl === 'string'
        ? { explorerUrl: raw.explorerUrl }
        : {}),
      ...(verdict ? { verdict } : {}),
      ...(attribution ? { attribution } : {}),
      notes: typeof raw.notes === 'string' ? raw.notes : '',
    },
  };
}

function validateAndHydrateRace(
  raw: unknown,
): { ok: true; value: ConcurrencyRaceResult } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'concurrencyRace must be an object.' };
  }
  if (!Array.isArray(raw.entries)) {
    return { ok: false, error: 'concurrencyRace.entries must be an array.' };
  }
  if (typeof raw.sameBlock !== 'boolean') {
    return { ok: false, error: 'concurrencyRace.sameBlock must be a boolean.' };
  }
  if (typeof raw.approvedCount !== 'number' || !Number.isFinite(raw.approvedCount)) {
    return { ok: false, error: 'concurrencyRace.approvedCount must be a number.' };
  }
  if (
    raw.winnerLabel !== null &&
    raw.winnerLabel !== undefined &&
    typeof raw.winnerLabel !== 'string'
  ) {
    return { ok: false, error: 'concurrencyRace.winnerLabel must be null or string.' };
  }
  if (typeof raw.invariantHolds !== 'boolean') {
    return { ok: false, error: 'concurrencyRace.invariantHolds must be a boolean.' };
  }
  if (typeof raw.explanation !== 'string') {
    return { ok: false, error: 'concurrencyRace.explanation must be a string.' };
  }

  const entries: RaceEntry[] = [];
  for (let i = 0; i < raw.entries.length; i++) {
    const item = raw.entries[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `concurrencyRace.entries[${i}] must be an object.` };
    }
    if (typeof item.label !== 'string') {
      return { ok: false, error: `concurrencyRace.entries[${i}].label must be a string.` };
    }
    if (
      item.txHash !== null &&
      item.txHash !== undefined &&
      (typeof item.txHash !== 'string' || !TX_HASH_STRICT_RE.test(item.txHash))
    ) {
      return { ok: false, error: `concurrencyRace.entries[${i}].txHash is invalid.` };
    }
    if (
      item.blockNumber !== null &&
      item.blockNumber !== undefined &&
      !isIntegerLike(item.blockNumber)
    ) {
      return { ok: false, error: `concurrencyRace.entries[${i}].blockNumber is invalid.` };
    }
    if (
      item.transactionIndex !== null &&
      item.transactionIndex !== undefined &&
      typeof item.transactionIndex !== 'number'
    ) {
      return { ok: false, error: `concurrencyRace.entries[${i}].transactionIndex is invalid.` };
    }
    if (typeof item.status !== 'string' || !VALID_RACE_STATUSES.has(item.status)) {
      return { ok: false, error: `concurrencyRace.entries[${i}].status is invalid.` };
    }
    if (
      item.feePayerClass !== undefined &&
      (typeof item.feePayerClass !== 'string' ||
        !VALID_FEE_PAYER_CLASSES.has(item.feePayerClass))
    ) {
      return { ok: false, error: `concurrencyRace.entries[${i}].feePayerClass is invalid.` };
    }
    if (item.error !== undefined && typeof item.error !== 'string') {
      return { ok: false, error: `concurrencyRace.entries[${i}].error must be a string.` };
    }
    let report: FeeAttributionReport | undefined;
    if (item.report !== undefined) {
      const reportRes = validateAndHydrateAttribution(
        item.report,
        `concurrencyRace.entries[${i}].report`,
      );
      if (!reportRes.ok) {
        return reportRes;
      }
      report = reportRes.value;
    }

    entries.push({
      label: item.label,
      txHash: (item.txHash ?? null) as Hex | null,
      blockNumber: asNullableBigInt(item.blockNumber),
      transactionIndex:
        item.transactionIndex === undefined
          ? null
          : (item.transactionIndex as number | null),
      status: item.status as RaceEntry['status'],
      ...(typeof item.feePayerClass === 'string'
        ? { feePayerClass: item.feePayerClass as FeePayerClass }
        : {}),
      ...(report ? { report } : {}),
      ...(typeof item.error === 'string' ? { error: item.error } : {}),
    });
  }

  return {
    ok: true,
    value: {
      entries,
      sameBlock: raw.sameBlock,
      approvedCount: raw.approvedCount,
      winnerLabel: (raw.winnerLabel ?? null) as string | null,
      invariantHolds: raw.invariantHolds,
      explanation: raw.explanation,
    },
  };
}

export function parseImportedProofBundle(
  rawJson: string,
): { ok: true; bundle: SubmissionProofBundle } | { ok: false; error: string } {
  const byteLength = new TextEncoder().encode(rawJson).byteLength;
  if (byteLength > MAX_IMPORT_JSON_BYTES) {
    return {
      ok: false,
      error: `Imported receipts.json (${byteLength} bytes) exceeds 1 MiB (${MAX_IMPORT_JSON_BYTES} bytes) limit.`,
    };
  }

  try {
    assertNoSecrets(rawJson);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Blocked imported bundle containing potential secret material.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in receipts.json.' };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: 'Expected a SubmissionProofBundle JSON object.',
    };
  }

  const rec = parsed;
  if (
    typeof rec.accountBAddress !== 'string' ||
    !ADDRESS_STRICT_RE.test(rec.accountBAddress)
  ) {
    return {
      ok: false,
      error: 'Bundle is missing a valid accountBAddress.',
    };
  }
  if (!isPlainObject(rec.accountBControl)) {
    return {
      ok: false,
      error: 'Bundle accountBControl must be a JSON object.',
    };
  }
  if (!Array.isArray(rec.boundaries)) {
    return {
      ok: false,
      error: 'Bundle is missing boundaries array.',
    };
  }
  if (rec.network !== undefined && !isPlainObject(rec.network)) {
    return {
      ok: false,
      error: 'Bundle network field must be a JSON object.',
    };
  }
  const net = isPlainObject(rec.network) ? rec.network : {};
  if (
    net.explorerUrl !== undefined &&
    (typeof net.explorerUrl !== 'string' || !isSafeHttpUrl(net.explorerUrl))
  ) {
    return {
      ok: false,
      error: 'Bundle network.explorerUrl must be an http:// or https:// URL.',
    };
  }
  if (
    net.rpcUrl !== undefined &&
    (typeof net.rpcUrl !== 'string' || !isSafeHttpUrl(net.rpcUrl))
  ) {
    return {
      ok: false,
      error: 'Bundle network.rpcUrl must be an http:// or https:// URL.',
    };
  }

  if (rec.snapshots !== undefined && !Array.isArray(rec.snapshots)) {
    return {
      ok: false,
      error: 'Bundle snapshots must be an array.',
    };
  }
  const snapshotsRaw = Array.isArray(rec.snapshots) ? rec.snapshots : [];
  const snapshots: SubmissionProofBundle['snapshots'] = [];
  for (let i = 0; i < snapshotsRaw.length; i++) {
    const snap = snapshotsRaw[i];
    if (!isPlainObject(snap)) {
      return { ok: false, error: `Bundle snapshots[${i}] must be an object.` };
    }
    if (
      snap.address !== undefined &&
      (typeof snap.address !== 'string' || !ADDRESS_STRICT_RE.test(snap.address))
    ) {
      return {
        ok: false,
        error: `Bundle snapshots[${i}].address must be a valid hex address.`,
      };
    }
    if (snap.balanceWei !== undefined && !isIntegerLike(snap.balanceWei)) {
      return { ok: false, error: `Bundle snapshots[${i}].balanceWei is invalid.` };
    }
    if (snap.nonce !== undefined && !isIntegerLike(snap.nonce)) {
      return { ok: false, error: `Bundle snapshots[${i}].nonce is invalid.` };
    }
    snapshots.push({
      label: String(snap.label ?? 'Account'),
      role: String(snap.role ?? ''),
      address: (snap.address ?? rec.accountBAddress) as Address,
      balanceWei: asBigInt(snap.balanceWei),
      nonce: asBigInt(snap.nonce),
      isActivated: Boolean(snap.isActivated),
      ...(typeof snap.quotaInfo === 'string'
        ? { quotaInfo: snap.quotaInfo }
        : {}),
    });
  }

  const controlRes = validateAndHydrateBoundaryRecord(
    rec.accountBControl,
    'accountBControl',
  );
  if (!controlRes.ok) {
    return controlRes;
  }

  const boundaries: BoundaryRecord[] = [];
  for (let i = 0; i < rec.boundaries.length; i++) {
    const bRes = validateAndHydrateBoundaryRecord(
      rec.boundaries[i],
      `boundaries[${i}]`,
    );
    if (!bRes.ok) {
      return bRes;
    }
    boundaries.push(bRes.value);
  }

  let concurrencyRace: ConcurrencyRaceResult | undefined;
  if (rec.concurrencyRace !== undefined) {
    const raceRes = validateAndHydrateRace(rec.concurrencyRace);
    if (!raceRes.ok) {
      return raceRes;
    }
    concurrencyRace = raceRes.value;
  }

  if (
    rec.reproCommands !== undefined &&
    (!Array.isArray(rec.reproCommands) ||
      rec.reproCommands.some((c) => typeof c !== 'string'))
  ) {
    return {
      ok: false,
      error: 'Bundle reproCommands must be an array of strings.',
    };
  }

  const bundle: SubmissionProofBundle = {
    generatedAt:
      typeof rec.generatedAt === 'string'
        ? rec.generatedAt
        : new Date().toISOString(),
    network: {
      name:
        typeof net.name === 'string' ? net.name : PHAROS_ATLANTIC.name,
      chainId:
        typeof net.chainId === 'number' && Number.isFinite(net.chainId)
          ? net.chainId
          : PHAROS_ATLANTIC.chainId,
      rpcUrl:
        typeof net.rpcUrl === 'string' ? net.rpcUrl : PHAROS_ATLANTIC.rpcUrl,
      explorerUrl:
        typeof net.explorerUrl === 'string'
          ? net.explorerUrl
          : PHAROS_ATLANTIC.explorerUrl,
    },
    accountBAddress: rec.accountBAddress as Address,
    snapshots,
    accountBControl: controlRes.value,
    boundaries,
    ...(concurrencyRace ? { concurrencyRace } : {}),
    reproCommands: Array.isArray(rec.reproCommands)
      ? (rec.reproCommands as string[])
      : [],
    ...(typeof rec.notes === 'string' ? { notes: rec.notes } : {}),
  };

  try {
    generateSubmissionProofMarkdown(bundle);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Imported bundle failed Submission Proof markdown/secret checks.',
    };
  }

  return { ok: true, bundle };
}

export function buildHonestCockpitBundle(params: {
  pool: SerializedSponsorPoolSnapshot | null;
  latestVerdict: {
    presetName: string;
    boundary: string;
    verdict: SerializedGuardVerdict;
  } | null;
  latestInspection: SerializedFeeAttributionReport | null;
}): { bundle: SubmissionProofBundle; markdown: string } {
  const { pool, latestVerdict, latestInspection } = params;
  const hydratedInspection = latestInspection
    ? hydrateSerializedReport(latestInspection)
    : undefined;
  const hydratedVerdict = latestVerdict
    ? hydrateSerializedVerdict(latestVerdict.verdict)
    : undefined;

  const snapshots: SubmissionProofBundle['snapshots'] = pool
    ? [
        ...(pool.challengeSponsor
          ? [
              {
                label: 'ChallengeSponsor',
                role: 'Step 2 primary admission contract (v0.20.0)',
                address: pool.challengeSponsor.address,
                balanceWei: asBigInt(pool.challengeSponsor.balanceWei),
                nonce: 0n,
                isActivated: pool.challengeSponsor.hasCode,
                quotaInfo:
                  pool.challengeSponsor.lockedBalanceWei !== undefined
                    ? `SponsorRegistry locked=${formatWeiToProsDisplay(pool.challengeSponsor.lockedBalanceWei, 4)} (${pool.challengeSponsor.lockedBalanceWei} wei)`
                    : `Observed at Atlantic block ${pool.blockNumber}`,
              },
            ]
          : []),
        {
          label: 'SponsorRegistry',
          role: 'Observed Atlantic sponsor gas registry',
          address: pool.sponsorVault.address,
          balanceWei: asBigInt(pool.sponsorVault.balanceWei),
          nonce: 0n,
          isActivated: pool.sponsorVault.hasCode,
          quotaInfo: `Observed at Atlantic block ${pool.blockNumber}`,
        },
        {
          label: 'TargetedSponsor',
          role: 'Legacy challenge sponsor admission contract',
          address: pool.targetedSponsor.address,
          balanceWei: asBigInt(pool.targetedSponsor.balanceWei),
          nonce: 0n,
          isActivated: pool.targetedSponsor.hasCode,
        },
        {
          label: 'FaucetSponsor',
          role: 'Warmup sponsor contract',
          address: pool.faucetSponsor.address,
          balanceWei: asBigInt(pool.faucetSponsor.balanceWei),
          nonce: 0n,
          isActivated: pool.faucetSponsor.hasCode,
        },
      ]
    : [];

  const boundaries: BoundaryRecord[] = [];
  if (latestVerdict && hydratedVerdict) {
    boundaries.push({
      boundary: latestVerdict.boundary,
      title: `Live Cockpit Simulation: ${latestVerdict.presetName}`,
      passed:
        latestVerdict.presetName === 'Valid run(1)' ||
        latestVerdict.presetName === 'Valid mint(5)'
          ? hydratedVerdict.safeToBroadcast
          : !hydratedVerdict.safeToBroadcast,
      verdict: hydratedVerdict,
      notes:
        'Evaluated live against Pharos Atlantic RPC via POST /api/preflight in Instant Audit Mode.',
    });
  }
  if (hydratedInspection) {
    boundaries.push({
      boundary: 'Boundary B (Live X-Ray)',
      title: `Live RPC Attribution Inspection (${truncateHex(hydratedInspection.txHash, 10, 6)})`,
      passed: true,
      txHash: hydratedInspection.txHash,
      explorerUrl: hydratedInspection.explorerUrl,
      attribution: hydratedInspection,
      notes: `Inspected live via GET /api/inspect (evidenceSource=${hydratedInspection.evidenceSource}).`,
    });
  }

  const bundle: SubmissionProofBundle = {
    generatedAt: new Date().toISOString(),
    network: {
      name: PHAROS_ATLANTIC.name,
      chainId: PHAROS_ATLANTIC.chainId,
      rpcUrl: pool?.rpcUrl ?? PHAROS_ATLANTIC.rpcUrl,
      explorerUrl: PHAROS_ATLANTIC.explorerUrl,
    },
    accountBAddress: DEFAULT_REFERENCE_SENDER,
    snapshots,
    accountBControl: {
      boundary: 'Control',
      title: 'Account B Control (Native 0x53 RLP Signer READY — Run CLI Live Verify)',
      passed: false,
      notes:
        'Native Type 0x53 RLP Signer is READY (256-nonce tested). Browser remains strictly key-free; run `pnpm cli verify --out SUBMISSION_PROOF.md` locally after configuring .env keys.',
    },
    boundaries,
    reproCommands: [
      'pnpm cli monitor',
      'pnpm cli inspect 0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b',
      'pnpm cli verify --dry-run --out SUBMISSION_PROOF.md',
      'pnpm cli verify --out SUBMISSION_PROOF.md',
    ],
    notes:
      'Generated from Mission Control Instant Audit Mode (live read-only Atlantic RPC checks; native 0x53 RLP signer ready; zero secrets present).',
  };

  return {
    bundle,
    markdown: generateSubmissionProofMarkdown(bundle),
  };
}
