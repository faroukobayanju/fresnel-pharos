export type Hex = `0x${string}`;
export type Address = `0x${string}`;

export interface SponsorCall {
  to: Address;
  value: bigint;
  data: Hex;
}

export interface PaymentContext {
  chainId: bigint;
  sender: Address;
  nonce: bigint;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  calls: SponsorCall[];
  payerData: Hex;
}

export type CheckSeverity = 'PASS' | 'WARN' | 'BLOCK';

export interface PreflightCheck {
  id: string;
  name: string;
  severity: CheckSeverity;
  passed: boolean;
  message: string;
  remediation?: string;
  details?: Record<string, unknown>;
}

export interface GuardPolicy {
  allowNonZeroValue?: boolean;
  allowedTargets?: Address[];
  allowedSelectors?: Hex[];
  maxGasLimit?: bigint;
  maxGasInflationRatio?: number;
  requireActivatedSender?: boolean;
  allowUnverifiedPayerData?: boolean;
}

export type QuotaRisk =
  | 'NONE'
  | 'SPONSOR_REVERT_DRAIN'
  | 'SENDER_REJECTION_FEE'
  | 'GAS_LOCKUP';

export interface GuardVerdict {
  verdict: 'ALLOW' | 'BLOCK' | 'WARN';
  safeToBroadcast: boolean;
  estimatedQuotaRisk: QuotaRisk;
  checks: PreflightCheck[];
  estimatedGas?: bigint;
  summary: string;
}

export interface BalanceDelta {
  address: Address;
  beforeWei: bigint | null;
  afterWei: bigint | null;
  deltaWei: bigint | null;
}

export type FeePayerClass =
  | 'SPONSOR_PAID_SUCCESS'
  | 'SPONSOR_PAID_REVERT_DRAIN'
  | 'SENDER_PAID_DIRECT_OR_REJECTED'
  | 'INCONCLUSIVE_LOGS_ONLY';

export type EvidenceSource =
  | 'live-snapshot'
  | 'archive-state'
  | 'receipt-logs-only';

export interface TargetedSponsorLogEvent {
  sponsor: Address;
  sender: Address;
  target: Address;
  feeOrFlag: bigint;
  gasLimit: bigint;
}

export interface QuotaReservedLogEvent {
  sponsor: Address;
  sender: Address;
  nonce: bigint;
  reservedWei: bigint;
  remainingWei: bigint;
}

export interface FeeAttributionReport {
  txHash: Hex;
  explorerUrl: string;
  blockNumber: bigint | null;
  transactionIndex: number | null;
  txType: string;
  status: 'success' | 'reverted' | 'pending';
  from: Address | null;
  to: Address | null;
  sponsor: Address | null;
  target: Address | null;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  totalFeeWei: bigint;
  senderBalance: BalanceDelta;
  sponsorBalance?: BalanceDelta;
  senderDeltaWei: bigint | null;
  sponsorDeltaMatchesFee: boolean | null;
  quotaDrainedOnRevert: boolean;
  feePayerClass: FeePayerClass;
  evidenceSource: EvidenceSource;
  decodedLog: TargetedSponsorLogEvent | null;
  decodedQuotaReserved?: QuotaReservedLogEvent | null;
  decodedWillPay: PaymentContext | null;
  narrative: string;
}

export interface RaceEntry {
  label: string;
  txHash: Hex | null;
  blockNumber: bigint | null;
  transactionIndex: number | null;
  status: 'success' | 'reverted' | 'rejected' | 'pending';
  feePayerClass?: FeePayerClass;
  report?: FeeAttributionReport;
  error?: string;
}

export interface ConcurrencyRaceResult {
  entries: RaceEntry[];
  sameBlock: boolean;
  approvedCount: number;
  winnerLabel: string | null;
  invariantHolds: boolean;
  explanation: string;
}

export interface AccountSnapshot {
  label: string;
  role: string;
  address: Address;
  balanceWei: bigint;
  nonce: bigint;
  isActivated: boolean;
  quotaInfo?: string;
}

export interface BoundaryRecord {
  boundary: string;
  title: string;
  passed: boolean;
  txHash?: Hex;
  explorerUrl?: string;
  verdict?: GuardVerdict;
  attribution?: FeeAttributionReport;
  notes: string;
}

export interface SubmissionProofBundle {
  generatedAt: string;
  network: {
    name: string;
    chainId: number;
    rpcUrl: string;
    explorerUrl: string;
  };
  accountBAddress: Address;
  snapshots: AccountSnapshot[];
  accountBControl: BoundaryRecord;
  boundaries: BoundaryRecord[];
  concurrencyRace?: ConcurrencyRaceResult;
  reproCommands: string[];
  notes?: string;
}
