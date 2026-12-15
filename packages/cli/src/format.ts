import {
  SecretLeakError,
  assertNoSecrets,
  type BalanceDelta,
  type FeeAttributionReport,
  type GuardVerdict,
  type SponsorPoolAccountState,
  type SponsorPoolSnapshot,
} from '@pharos-flightcheck/sdk';
import type { VerifySummary } from './types.js';

export interface FormatOptions {
  color?: boolean;
}

const SECRET_ENV_KEY_RE =
  /(?:PRIVATE|SECRET|MNEMONIC|SEED|PASSPHRASE|SIGNER|WALLET_KEY)/i;

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
} as const;

function style(text: string, code: string, color: boolean): string {
  return color ? `${code}${text}${ANSI.reset}` : text;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isRedactedPlaceholder(value: string): boolean {
  return /^(?:\*+|x+|\[?redacted\]?|<[^>]+>|\$[A-Z0-9_]+)$/i.test(value.trim());
}

/**
 * Collects non-empty secret literals (including bare 64-hex variants without `0x`)
 * from environment variables matching private-key/mnemonic naming patterns.
 */
export function collectSecretValues(
  env?: Record<string, string | undefined>,
): string[] {
  if (!env) {
    return [];
  }

  const secrets = new Set<string>();
  for (const [key, raw] of Object.entries(env)) {
    if (!SECRET_ENV_KEY_RE.test(key) || !raw) {
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.length < 16 || isRedactedPlaceholder(trimmed)) {
      continue;
    }
    secrets.add(trimmed);
    if (/^0x[0-9a-fA-F]{32,}$/.test(trimmed)) {
      secrets.add(trimmed.slice(2));
    }
  }

  return Array.from(secrets).sort((a, b) => b.length - a.length);
}

/**
 * Redacts environment private keys and inline secret assignments from arbitrary text.
 */
export function redactEnvSecrets(
  text: string,
  env?: Record<string, string | undefined>,
): string {
  let result = text;

  for (const secret of collectSecretValues(env)) {
    result = result.replace(new RegExp(escapeRegExp(secret), 'gi'), '[REDACTED]');
  }

  result = result
    .replace(
      /\b([A-Za-z0-9_]*private_?key)\b(\s*["']?\s*[:=]\s*["']?)(?:0x)?[0-9a-fA-F]{32,}(["']?)/gi,
      '$1$2[REDACTED]$3',
    )
    .replace(
      /(--private[-_]key(?:\s+|=)["']?)(?:0x)?[0-9a-fA-F]{32,}(["']?)/gi,
      '$1[REDACTED]$2',
    );

  return result;
}

/**
 * Verifies that `content` satisfies SDK `assertNoSecrets` and contains no
 * raw secret values present in `env`.
 */
export function assertNoEnvSecrets(
  content: string,
  env?: Record<string, string | undefined>,
): void {
  assertNoSecrets(content);

  const lower = content.toLowerCase();
  for (const secret of collectSecretValues(env)) {
    if (lower.includes(secret.toLowerCase())) {
      throw new SecretLeakError(
        'env-private-key',
        'Refusing to emit output: detected secret leak of environment private key material.',
      );
    }
  }
}

/**
 * Serializes arbitrary structures to formatted JSON while converting `bigint`
 * values to decimal strings and enforcing `assertNoEnvSecrets`.
 */
export function safeJsonStringify(
  value: unknown,
  env?: Record<string, string | undefined>,
  space = 2,
): string {
  const json = JSON.stringify(
    value,
    (_key, entry) => (typeof entry === 'bigint' ? entry.toString() : entry),
    space,
  );
  assertNoEnvSecrets(json, env);
  return json;
}

/** Formats wei using exact 18-decimal integer division without float precision loss. */
export function formatWeiToPros(wei: bigint): string {
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = abs / 1_000_000_000_000_000_000n;
  const frac = (abs % 1_000_000_000_000_000_000n)
    .toString()
    .padStart(18, '0')
    .replace(/0+$/, '');
  const prefix = negative ? '-' : '';
  return frac.length > 0 ? `${prefix}${whole}.${frac} PROS` : `${prefix}${whole} PROS`;
}

/** Backwards-compatible alias for formatting wei in Atlantic PROS. */
export function formatWeiToPhrs(wei: bigint): string {
  return formatWeiToPros(wei);
}

function formatWeiAmount(wei: bigint | null | undefined): string {
  if (wei === null || wei === undefined) {
    return 'null (archive state unavailable)';
  }
  return `${wei.toString()} wei (${formatWeiToPros(wei)})`;
}

function formatPoolAccount(
  label: string,
  account: SponsorPoolAccountState,
  color: boolean,
): string {
  const codeBadge = account.hasCode
    ? style('CONTRACT', ANSI.green, color)
    : style('EOA/EMPTY', ANSI.yellow, color);
  return [
    `  ${style(label.padEnd(16), ANSI.bold, color)} ${account.address} [${codeBadge}]`,
    `    Balance : ${formatWeiAmount(account.balanceWei)}`,
  ].join('\n');
}

export function formatSponsorPoolSnapshot(
  snapshot: SponsorPoolSnapshot,
  options: FormatOptions = {},
): string {
  const color = options.color ?? false;
  const header = style('Pharos Atlantic Sponsor Pool Telemetry', ANSI.cyan + ANSI.bold, color);
  const lines = [
    header,
    `RPC Endpoint : ${snapshot.rpcUrl}`,
    `Block Number : ${snapshot.blockNumber.toString()}`,
    '',
  ];

  if (snapshot.challengeSponsor) {
    lines.push(formatPoolAccount('ChallengeSponsor', snapshot.challengeSponsor, color));
    if (snapshot.challengeSponsor.lockedBalanceWei !== undefined) {
      lines.push(
        `    Locked Vault : ${formatWeiAmount(snapshot.challengeSponsor.lockedBalanceWei)}`,
      );
    }
    if (snapshot.challengeSponsor.maxGasPriceWei !== undefined) {
      lines.push(
        `    Max GasPrice : ${snapshot.challengeSponsor.maxGasPriceWei.toString()} wei`,
      );
    }
    if (snapshot.challengeSponsor.pendingWithdrawalAmountWei !== undefined) {
      lines.push(
        `    Pending Wdrw : ${formatWeiAmount(snapshot.challengeSponsor.pendingWithdrawalAmountWei)}`,
      );
    }
    if (snapshot.challengeSponsor.paused !== undefined) {
      lines.push(`    Paused       : ${String(snapshot.challengeSponsor.paused)}`);
    }
  }

  lines.push(
    formatPoolAccount('SponsorRegistry', snapshot.sponsorVault, color),
    formatPoolAccount('TargetedSponsor', snapshot.targetedSponsor, color),
    formatPoolAccount('FaucetSponsor', snapshot.faucetSponsor, color),
  );

  return lines.join('\n');
}

function verdictStyle(verdict: GuardVerdict['verdict'], color: boolean): string {
  switch (verdict) {
    case 'ALLOW':
      return style('ALLOW', ANSI.green + ANSI.bold, color);
    case 'WARN':
      return style('WARN', ANSI.yellow + ANSI.bold, color);
    case 'BLOCK':
      return style('BLOCK', ANSI.red + ANSI.bold, color);
  }
}

function severityTag(severity: 'PASS' | 'WARN' | 'BLOCK', color: boolean): string {
  switch (severity) {
    case 'PASS':
      return style('[PASS]', ANSI.green, color);
    case 'WARN':
      return style('[WARN]', ANSI.yellow, color);
    case 'BLOCK':
      return style('[BLOCK]', ANSI.red, color);
  }
}

export function formatGuardVerdict(
  verdict: GuardVerdict,
  options: FormatOptions = {},
): string {
  const color = options.color ?? false;
  const header = style('Pharos 0x53 Preflight Guard Verdict', ANSI.cyan + ANSI.bold, color);
  const lines: string[] = [
    header,
    `Verdict      : ${verdictStyle(verdict.verdict, color)} (safeToBroadcast=${verdict.safeToBroadcast})`,
    `Quota Risk   : ${verdict.estimatedQuotaRisk}`,
    `EstimatedGas : ${verdict.estimatedGas !== undefined ? verdict.estimatedGas.toString() : 'n/a'}`,
    `Summary      : ${verdict.summary}`,
    '',
    style('Checks:', ANSI.bold, color),
  ];

  for (const check of verdict.checks) {
    lines.push(
      `  ${severityTag(check.severity, color)} ${check.id} (${check.name}): ${check.message}`,
    );
    if (check.remediation) {
      lines.push(`         Remediation: ${check.remediation}`);
    }
  }

  return lines.join('\n');
}

function formatDeltaLine(label: string, delta: BalanceDelta | undefined): string {
  if (!delta) {
    return `${label.padEnd(15)}: n/a`;
  }
  return `${label.padEnd(15)}: ${delta.address} | before=${delta.beforeWei ?? 'null'} | after=${delta.afterWei ?? 'null'} | delta=${formatWeiAmount(delta.deltaWei)}`;
}

export function formatAttributionReport(
  report: FeeAttributionReport,
  options: FormatOptions = {},
): string {
  const color = options.color ?? false;
  const header = style('Pharos 0x53 Fee-Attribution X-Ray', ANSI.cyan + ANSI.bold, color);
  const classTone =
    report.feePayerClass === 'SPONSOR_PAID_SUCCESS'
      ? ANSI.green + ANSI.bold
      : report.feePayerClass === 'SPONSOR_PAID_REVERT_DRAIN'
        ? ANSI.red + ANSI.bold
        : ANSI.yellow + ANSI.bold;

  const lines: string[] = [
    header,
    `Tx Hash        : ${report.txHash}`,
    `Explorer       : ${report.explorerUrl}`,
    `Tx Type/Status : ${report.txType} / ${report.status}`,
    `Block/TxIndex  : ${report.blockNumber !== null ? report.blockNumber.toString() : 'pending'} / ${report.transactionIndex ?? '—'}`,
    `Fee Payer      : ${style(report.feePayerClass, classTone, color)} (evidence=${report.evidenceSource})`,
    `Sponsor        : ${report.sponsor ?? 'none'}`,
    `Target         : ${report.target ?? 'none'}`,
    `Gas & Price    : ${report.gasUsed.toString()} gas * ${report.effectiveGasPrice.toString()} wei`,
    `Total Fee      : ${formatWeiAmount(report.totalFeeWei)}`,
    formatDeltaLine('Sender Delta', report.senderBalance),
    formatDeltaLine('Sponsor Delta', report.sponsorBalance),
    `DrainOnRevert  : ${String(report.quotaDrainedOnRevert)}`,
    `Matches Fee    : ${report.sponsorDeltaMatchesFee === null ? 'null' : String(report.sponsorDeltaMatchesFee)}`,
  ];

  if (report.decodedLog) {
    lines.push(
      `Sponsor Log 0  : sponsor=${report.decodedLog.sponsor} sender=${report.decodedLog.sender} target=${report.decodedLog.target} feeOrFlag=${report.decodedLog.feeOrFlag.toString()} gasLimit=${report.decodedLog.gasLimit.toString()}`,
    );
  }

  if (report.decodedQuotaReserved) {
    lines.push(
      `QuotaReserved  : sponsor=${report.decodedQuotaReserved.sponsor} sender=${report.decodedQuotaReserved.sender} nonce=${report.decodedQuotaReserved.nonce.toString()} reservedWei=${report.decodedQuotaReserved.reservedWei.toString()} remainingWei=${report.decodedQuotaReserved.remainingWei.toString()}`,
    );
  }

  if (report.decodedWillPay) {
    lines.push(
      `willPay(ctx)   : sender=${report.decodedWillPay.sender} nonce=${report.decodedWillPay.nonce.toString()} gasLimit=${report.decodedWillPay.gasLimit.toString()} calls=${report.decodedWillPay.calls.length}`,
    );
  }

  lines.push(`Narrative      : ${report.narrative}`);
  return lines.join('\n');
}

export function formatVerifySummary(
  summary: VerifySummary,
  options: FormatOptions = {},
): string {
  const color = options.color ?? false;
  const header = style(
    `Pharos FlightCheck Verify (${summary.mode})`,
    ANSI.cyan + ANSI.bold,
    color,
  );
  const lines: string[] = [
    header,
    `Generated At   : ${summary.generatedAt}`,
    `Account B      : ${summary.accountBAddress}`,
    `Boundaries     : ${summary.passedCount}/${summary.boundaryCount} passed`,
    `Bonus C Race   : ${summary.bonusCExecuted ? 'executed' : 'not executed'}`,
    `Proof File     : ${summary.proofPath ?? 'not written (dry-run without --out)'}`,
    `Receipts File  : ${summary.receiptsPath ?? 'not written (dry-run without --out)'}`,
  ];
  if (summary.notes) {
    lines.push(`Notes          : ${summary.notes}`);
  }
  return lines.join('\n');
}
