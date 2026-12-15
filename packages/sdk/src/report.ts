import { formatEther } from 'viem';
import { PHAROS_ATLANTIC } from './constants.js';
import type {
  Address,
  BoundaryRecord,
  FeeAttributionReport,
  GuardVerdict,
  Hex,
  SubmissionProofBundle,
} from './types.js';

/**
 * Thrown when serialized proof output or markdown contains unredacted private keys
 * or mnemonic seed phrases.
 */
export class SecretLeakError extends Error {
  readonly patternName: string;

  constructor(patternName: string, message?: string) {
    super(
      message ??
        `Refusing to emit output: detected potential secret leak (${patternName}). Remove raw private keys or seed phrases and use redacted placeholders instead.`,
    );
    this.name = 'SecretLeakError';
    this.patternName = patternName;
  }
}

const NON_BIP39_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'were',
  'been',
  'have',
  'has',
  'into',
  'will',
  'not',
  'your',
  'their',
  'would',
  'could',
  'should',
]);

const BIP39_WORD_COUNTS = new Set([12, 15, 18, 21, 24]);

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isRedactedOrEnvRef(rawValue: string): boolean {
  const val = stripOuterQuotes(rawValue);
  if (val.length === 0) {
    return true;
  }
  if (val.startsWith('$')) {
    return true;
  }
  if (
    (val.startsWith('<') && val.endsWith('>')) ||
    (val.startsWith('[') && val.endsWith(']'))
  ) {
    return true;
  }
  return /^(?:\*+|x+|redacted|none|null|undefined|false|true|changeme|placeholder|\.\.\.)$/i.test(
    val,
  );
}

function scanSecretPatterns(content: string): void {
  const privateKeyAssignmentRe =
    /\b([A-Za-z0-9_]*private_?key)\b\s*["']?\s*[:=]\s*("[^"\n]*"|'[^'\n]*'|[^\s,;)}\]]+)/gi;
  for (const match of content.matchAll(privateKeyAssignmentRe)) {
    const keyName = match[1] ?? 'PRIVATE_KEY';
    const value = stripOuterQuotes(match[2] ?? '');
    if (isRedactedOrEnvRef(value)) {
      continue;
    }
    if (/^(?:0x)?[0-9a-fA-F]{32,}$/.test(value)) {
      throw new SecretLeakError(
        `private-key-hex (${keyName})`,
        `Secret leak detected in assignment to "${keyName}": raw hexadecimal private key material must never appear in output.`,
      );
    }
    if (value.length >= 12 && !/^https?:\/\//i.test(value)) {
      throw new SecretLeakError(
        `private-key-assignment (${keyName})`,
        `Secret leak detected in assignment to "${keyName}": unredacted secret literal must never appear in output.`,
      );
    }
  }

  const cliPrivateKeyFlagRe =
    /--private[-_]key(?:\s+|=)("[^"\n]*"|'[^'\n]*'|[^\s]+)/gi;
  for (const match of content.matchAll(cliPrivateKeyFlagRe)) {
    const value = stripOuterQuotes(match[1] ?? '');
    if (isRedactedOrEnvRef(value)) {
      continue;
    }
    if (/^(?:0x)?[0-9a-fA-F]{32,}$/.test(value)) {
      throw new SecretLeakError(
        'cli-private-key-flag',
        'Secret leak detected in "--private-key" CLI flag: pass an env reference instead of raw key hex.',
      );
    }
  }

  const secret64HexRe =
    /\b([A-Z0-9_]*(?:SECRET|MNEMONIC|SEED|PASSPHRASE|PRIVATE|SIGNER|WALLET_KEY)[A-Z0-9_]*)\b\s*["']?\s*[:=]\s*["']?((?:0x)?[0-9a-fA-F]{64})\b/gi;
  for (const match of content.matchAll(secret64HexRe)) {
    const keyName = match[1] ?? 'SECRET';
    throw new SecretLeakError(
      `secret-64-hex (${keyName})`,
      `Secret leak detected in assignment to "${keyName}": unredacted 64-hex secret value must never appear in output.`,
    );
  }

  const mnemonicAssignmentRe =
    /\b(mnemonic|seed[\s_]?phrase|seedPhrase|recovery[\s_]?phrase|recoveryPhrase)\b\s*["']?\s*[:=]\s*("[^"\n]*"|'[^'\n]*'|[^\n]+)/gi;
  for (const match of content.matchAll(mnemonicAssignmentRe)) {
    const keyName = match[1] ?? 'mnemonic';
    const value = stripOuterQuotes(match[2] ?? '');
    if (isRedactedOrEnvRef(value)) {
      continue;
    }
    const words = value.trim().split(/\s+/);
    const alphaWords = words.filter((w) => /^[a-z]{2,12}$/.test(w));
    if (alphaWords.length >= 6) {
      throw new SecretLeakError(
        `mnemonic-assignment (${keyName})`,
        `Secret leak detected in assignment to "${keyName}": mnemonic words must never appear in output.`,
      );
    }
  }

  const quotedSeedPhraseRe =
    /\\*(['"])([a-z]{3,8}(?:\s+[a-z]{3,8}){11,23})\\*\1/g;
  for (const match of content.matchAll(quotedSeedPhraseRe)) {
    const words = (match[2] ?? '').trim().split(/\s+/);
    if (!BIP39_WORD_COUNTS.has(words.length)) {
      continue;
    }
    if (words.some((w) => NON_BIP39_STOPWORDS.has(w))) {
      continue;
    }
    throw new SecretLeakError(
      'seed-phrase-literal',
      'Secret leak detected: potential 12-24 word seed phrase literal must never appear in output.',
    );
  }
}

/**
 * Scans generated Markdown or JSON output for raw private keys, unredacted secret
 * env assignments, or BIP-39 mnemonic phrases, while permitting public 32-byte
 * transaction hashes, addresses, and event topics.
 */
export function assertNoSecrets(content: string): void {
  scanSecretPatterns(content);
  const unescapedQuotes = content
    .replace(/\\u0022/gi, '"')
    .replace(/\\u0027/gi, "'")
    .replace(/\\(["'])/g, '$1');
  if (unescapedQuotes !== content) {
    scanSecretPatterns(unescapedQuotes);
  }
}

/**
 * Serializes a `SubmissionProofBundle` to formatted JSON (converting `bigint` values
 * to decimal strings) and enforces `assertNoSecrets` before returning.
 */
export function serializeProofBundleJson(bundle: SubmissionProofBundle): string {
  const json = JSON.stringify(
    bundle,
    (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
    2,
  );
  assertNoSecrets(json);
  return json;
}

function sanitizeTripleBackticks(value: string): string {
  return value.replace(/`{3,}/g, '` ` `');
}

function sanitizeInlineMarkdown(value: string): string {
  return sanitizeTripleBackticks(value.replace(/\r?\n+/g, ' ')).trim();
}

function sanitizeCodeSpan(value: string): string {
  return value
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/`/g, "'")
    .trim();
}

function sanitizeFenceCommand(command: string): string {
  return sanitizeTripleBackticks(command.replace(/\r?\n+/g, ' '));
}

function escapeCell(value: string): string {
  return sanitizeTripleBackticks(
    value.replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|'),
  ).trim();
}

function formatWei(value: bigint | null | undefined): string {
  return value !== null && value !== undefined ? value.toString() : 'null';
}

function formatPhrs(value: bigint | null | undefined): string {
  if (value === null || value === undefined) {
    return '—';
  }
  return formatEther(value);
}

/** Validates that a URL uses an explicit `http:` or `https:` scheme. */
export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeExplorerBase(explorerUrl: string): string {
  const trimmed = explorerUrl.trim();
  if (!isSafeHttpUrl(trimmed)) {
    return '';
  }
  return new URL(trimmed).href.replace(/\/+$/, '').replace(/\)/g, '%29');
}

function formatTxLink(
  txHash: Hex | null | undefined,
  explicitUrl: string | undefined,
  explorerBase: string,
): string {
  if (!txHash) {
    return '—';
  }
  const safeHash = sanitizeCodeSpan(txHash);
  if (explicitUrl !== undefined && explicitUrl.trim() !== '') {
    if (!isSafeHttpUrl(explicitUrl)) {
      return `\`${safeHash}\``;
    }
    const safeExplicit = new URL(explicitUrl.trim()).href.replace(/\)/g, '%29');
    return `[\`${safeHash}\`](${safeExplicit})`;
  }
  const safeBase = normalizeExplorerBase(explorerBase);
  if (!safeBase) {
    return `\`${safeHash}\``;
  }
  const candidate = `${safeBase}/tx/${encodeURIComponent(txHash)}`;
  if (!isSafeHttpUrl(candidate)) {
    return `\`${safeHash}\``;
  }
  return `[\`${safeHash}\`](${new URL(candidate).href.replace(/\)/g, '%29')})`;
}

function formatAddressLink(address: Address, explorerBase: string): string {
  const safeAddr = sanitizeCodeSpan(address);
  const safeBase = normalizeExplorerBase(explorerBase);
  if (!safeBase) {
    return `\`${safeAddr}\``;
  }
  const candidate = `${safeBase}/address/${encodeURIComponent(address)}`;
  if (!isSafeHttpUrl(candidate)) {
    return `\`${safeAddr}\``;
  }
  return `[\`${safeAddr}\`](${new URL(candidate).href.replace(/\)/g, '%29')})`;
}

function isBoundaryA(boundary: string): boolean {
  return /\bboundary[\s_-]*a(?![a-z])|^a(?:[\s_:\-.0-9]|$)/i.test(boundary.trim());
}

function isBoundaryB(boundary: string): boolean {
  return /\bboundary[\s_-]*b(?![a-z])|^b(?:[\s_:\-.0-9]|$)/i.test(boundary.trim());
}

function renderVerdictChecks(verdict: GuardVerdict): string[] {
  const lines: string[] = [
    `- **Preflight Verdict:** \`${sanitizeCodeSpan(verdict.verdict)}\` | **Safe To Broadcast:** \`${verdict.safeToBroadcast}\` | **Quota Risk:** \`${sanitizeCodeSpan(verdict.estimatedQuotaRisk)}\``,
    `- **Summary:** ${sanitizeInlineMarkdown(verdict.summary)}`,
  ];
  if (verdict.estimatedGas !== undefined) {
    lines.push(`- **Estimated Gas:** \`${verdict.estimatedGas.toString()}\``);
  }
  if (verdict.checks.length > 0) {
    lines.push('');
    lines.push('| Check ID | Severity | Passed | Message | Remediation |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const check of verdict.checks) {
      lines.push(
        `| \`${sanitizeCodeSpan(check.id)}\` | \`${sanitizeCodeSpan(check.severity)}\` | ${check.passed ? 'Yes' : 'No'} | ${escapeCell(check.message)} | ${escapeCell(check.remediation ?? '—')} |`,
      );
    }
  }
  return lines;
}

function renderAttributionDetails(
  attribution: FeeAttributionReport,
  explorerBase: string,
): string[] {
  const blockLabel =
    attribution.blockNumber !== null
      ? `${attribution.blockNumber.toString()} (txIndex=${attribution.transactionIndex ?? '—'})`
      : 'pending';
  const lines: string[] = [
    '| Field | Value |',
    '| --- | --- |',
    `| Tx Hash | ${formatTxLink(attribution.txHash, attribution.explorerUrl, explorerBase)} |`,
    `| Tx Type | \`${sanitizeCodeSpan(attribution.txType)}\` |`,
    `| Status | \`${sanitizeCodeSpan(attribution.status)}\` |`,
    `| Block / Tx Index | \`${sanitizeCodeSpan(blockLabel)}\` |`,
    `| Sponsor | ${attribution.sponsor ? formatAddressLink(attribution.sponsor, explorerBase) : '—'} |`,
    `| Target | ${attribution.target ? formatAddressLink(attribution.target, explorerBase) : '—'} |`,
    `| Gas Used | \`${attribution.gasUsed.toString()}\` |`,
    `| Effective Gas Price (wei) | \`${attribution.effectiveGasPrice.toString()}\` |`,
    `| Total Fee (wei) | \`${attribution.totalFeeWei.toString()}\` (${formatPhrs(attribution.totalFeeWei)} ${PHAROS_ATLANTIC.gasSymbol}) |`,
    `| Sender Delta (wei) | \`${formatWei(attribution.senderDeltaWei)}\` |`,
    `| Sponsor Delta (wei) | \`${formatWei(attribution.sponsorBalance?.deltaWei)}\` |`,
    `| Sponsor Delta Matches Fee | \`${attribution.sponsorDeltaMatchesFee === null ? 'null' : String(attribution.sponsorDeltaMatchesFee)}\` |`,
    `| Quota Drained On Revert | \`${String(attribution.quotaDrainedOnRevert)}\` |`,
    `| Fee Payer Class | \`${sanitizeCodeSpan(attribution.feePayerClass)}\` |`,
    `| Evidence Source | \`${sanitizeCodeSpan(attribution.evidenceSource)}\` |`,
    '',
    `- **Narrative:** ${sanitizeInlineMarkdown(attribution.narrative)}`,
  ];

  if (attribution.decodedLog) {
    lines.push(
      `- **TargetedSponsor Log:** sponsor=\`${sanitizeCodeSpan(attribution.decodedLog.sponsor)}\`, sender=\`${sanitizeCodeSpan(attribution.decodedLog.sender)}\`, target=\`${sanitizeCodeSpan(attribution.decodedLog.target)}\`, feeOrFlag=\`${attribution.decodedLog.feeOrFlag.toString()}\`, gasLimit=\`${attribution.decodedLog.gasLimit.toString()}\``,
    );
  }
  if (attribution.decodedQuotaReserved) {
    lines.push(
      `- **ChallengeSponsor QuotaReserved:** sponsor=\`${sanitizeCodeSpan(attribution.decodedQuotaReserved.sponsor)}\`, sender=\`${sanitizeCodeSpan(attribution.decodedQuotaReserved.sender)}\`, nonce=\`${attribution.decodedQuotaReserved.nonce.toString()}\`, reservedWei=\`${attribution.decodedQuotaReserved.reservedWei.toString()}\`, remainingWei=\`${attribution.decodedQuotaReserved.remainingWei.toString()}\``,
    );
  }
  if (attribution.decodedWillPay) {
    lines.push(
      `- **Decoded \`willPay\` Sender:** \`${sanitizeCodeSpan(attribution.decodedWillPay.sender)}\` (nonce=\`${attribution.decodedWillPay.nonce.toString()}\`, gasLimit=\`${attribution.decodedWillPay.gasLimit.toString()}\`, calls=${attribution.decodedWillPay.calls.length})`,
    );
  }

  return lines;
}

function renderBoundarySummaryRow(
  record: BoundaryRecord,
  explorerBase: string,
): string {
  const verdictLabel = record.verdict
    ? `\`${sanitizeCodeSpan(record.verdict.verdict)}\` (${escapeCell(record.verdict.estimatedQuotaRisk)})`
    : '—';
  const safeLabel = record.verdict
    ? String(record.verdict.safeToBroadcast)
    : '—';
  const txCell = formatTxLink(
    record.txHash ?? record.attribution?.txHash,
    record.explorerUrl ?? record.attribution?.explorerUrl,
    explorerBase,
  );
  return `| ${escapeCell(record.boundary)} | ${escapeCell(record.title)} | ${record.passed ? 'PASS' : 'FAIL'} | ${verdictLabel} | ${safeLabel} | ${txCell} | ${escapeCell(record.notes)} |`;
}

/**
 * Generates a deterministic, judge-ready `SUBMISSION_PROOF.md` covering all 7
 * Pharos FlightCheck submission sections and enforces `assertNoSecrets` before returning.
 */
export function generateSubmissionProofMarkdown(
  bundle: SubmissionProofBundle,
): string {
  const explorerBase = normalizeExplorerBase(
    bundle.network.explorerUrl || PHAROS_ATLANTIC.explorerUrl,
  );

  const lines: string[] = [
    '# Pharos FlightCheck — Submission Proof',
    '',
    `- **Generated At:** \`${sanitizeCodeSpan(bundle.generatedAt)}\``,
    `- **Network:** ${sanitizeInlineMarkdown(bundle.network.name)} (Chain ID \`${bundle.network.chainId}\`)`,
    `- **Account B Public Address:** \`${sanitizeCodeSpan(bundle.accountBAddress)}\``,
  ];

  if (bundle.notes) {
    lines.push(`- **Notes:** ${sanitizeInlineMarkdown(bundle.notes)}`);
  }

  // 1. Network & Sponsor Contracts
  lines.push(
    '',
    '## 1. Network & Sponsor Contracts',
    '',
    '| Parameter | Value |',
    '| --- | --- |',
    `| Network Name | ${escapeCell(bundle.network.name)} |`,
    `| Chain ID | \`${bundle.network.chainId}\` (\`${PHAROS_ATLANTIC.chainIdHex}\`) |`,
    `| Native Sponsored Tx Type | \`${PHAROS_ATLANTIC.txType}\` |`,
    `| Gas Token | \`${PHAROS_ATLANTIC.gasToken}\` |`,
    `| RPC URL | \`${sanitizeCodeSpan(bundle.network.rpcUrl)}\` |`,
    `| Explorer URL | ${explorerBase ? escapeCell(explorerBase) : '—'} |`,
    '',
    '| Contract | Address |',
    '| --- | --- |',
    `| \`ChallengeSponsor\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.challengeSponsor, explorerBase)} |`,
    `| \`SponsorRegistry\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.sponsorRegistry, explorerBase)} |`,
    `| \`FaucetSponsor\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.faucetSponsor, explorerBase)} |`,
    `| \`TargetedSponsor\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.targetedSponsor, explorerBase)} |`,
    `| \`SponsorVault\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.sponsorVault, explorerBase)} |`,
    `| \`ReferenceApp\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.referenceApp, explorerBase)} |`,
    `| \`DefaultReferenceApp\` | ${formatAddressLink(PHAROS_ATLANTIC.contracts.defaultReferenceApp, explorerBase)} |`,
  );

  // 2. Initial Account & Quota Snapshots
  lines.push(
    '',
    '## 2. Initial Account & Quota Snapshots',
    '',
    `| Account | Role | Address | Balance (wei) | Balance (${PHAROS_ATLANTIC.gasSymbol}) | Nonce | Activated | Quota / Notes |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  if (bundle.snapshots.length === 0) {
    lines.push('| — | — | — | — | — | — | — | No snapshots recorded |');
  } else {
    for (const snap of bundle.snapshots) {
      lines.push(
        `| ${escapeCell(snap.label)} | ${escapeCell(snap.role)} | \`${sanitizeCodeSpan(snap.address)}\` | \`${snap.balanceWei.toString()}\` | ${formatPhrs(snap.balanceWei)} | \`${snap.nonce.toString()}\` | ${snap.isActivated ? 'Yes' : 'No'} | ${escapeCell(snap.quotaInfo ?? '—')} |`,
      );
    }
  }

  // 3. Account B Control Transaction
  const control = bundle.accountBControl;
  const controlTxHash = control.txHash ?? control.attribution?.txHash;
  const controlExplorer =
    control.explorerUrl ?? control.attribution?.explorerUrl;
  lines.push(
    '',
    '## 3. Account B Control Transaction',
    '',
    `- **Scenario:** ${sanitizeInlineMarkdown(control.title)}`,
    `- **Result:** ${control.passed ? 'PASS' : 'FAIL'}`,
    `- **Account B Public Address:** \`${sanitizeCodeSpan(bundle.accountBAddress)}\``,
    `- **Transaction Link:** ${formatTxLink(controlTxHash, controlExplorer, explorerBase)}`,
    `- **Notes:** ${sanitizeInlineMarkdown(control.notes)}`,
  );
  if (control.verdict) {
    lines.push('', ...renderVerdictChecks(control.verdict));
  }
  if (control.attribution) {
    lines.push(
      '',
      '### Control Fee-Attribution Proof',
      '',
      ...renderAttributionDetails(control.attribution, explorerBase),
    );
  }

  // Partition boundaries
  const boundaryARecords = bundle.boundaries.filter((b) =>
    isBoundaryA(b.boundary),
  );
  const boundaryBRecords = bundle.boundaries.filter(
    (b) => !isBoundaryA(b.boundary) && isBoundaryB(b.boundary),
  );
  const otherBoundaries = bundle.boundaries.filter(
    (b) => !isBoundaryA(b.boundary) && !isBoundaryB(b.boundary),
  );

  // 4. Boundary A (Identity & Call Isolation)
  lines.push(
    '',
    '## 4. Boundary A (Identity & Call Isolation)',
    '',
    '| Boundary | Scenario | Result | Preflight Verdict | Safe To Broadcast | Tx Receipt / Explorer | Notes |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  if (boundaryARecords.length === 0) {
    lines.push('| Boundary A | — | — | — | — | — | No Boundary A records supplied |');
  } else {
    for (const record of boundaryARecords) {
      lines.push(renderBoundarySummaryRow(record, explorerBase));
    }
  }

  if (boundaryARecords.length > 0) {
    lines.push('', '### Preflight Block Verdicts & Receipts');
    for (const record of boundaryARecords) {
      lines.push(
        '',
        `#### ${sanitizeInlineMarkdown(record.boundary)}: ${sanitizeInlineMarkdown(record.title)}`,
      );
      lines.push(
        `- **Receipt / Explorer:** ${formatTxLink(record.txHash ?? record.attribution?.txHash, record.explorerUrl ?? record.attribution?.explorerUrl, explorerBase)}`,
      );
      if (record.verdict) {
        lines.push(...renderVerdictChecks(record.verdict));
      }
      if (record.attribution) {
        lines.push('', ...renderAttributionDetails(record.attribution, explorerBase));
      }
    }
  }

  // 5. Boundary B (Fee Attribution & Quota Accounting)
  lines.push(
    '',
    '## 5. Boundary B (Fee Attribution & Quota Accounting)',
    '',
    '| Boundary | Scenario | Tx / Explorer | Status | Total Fee (wei) | Sender Delta (wei) | Sponsor Delta (wei) | Quota Drained on Revert | Fee Payer Class | Evidence Source | Verdict |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  if (boundaryBRecords.length === 0) {
    lines.push(
      '| Boundary B | — | — | — | — | — | — | — | — | — | No Boundary B records supplied |',
    );
  } else {
    for (const record of boundaryBRecords) {
      const attr = record.attribution;
      const txCell = formatTxLink(
        record.txHash ?? attr?.txHash,
        record.explorerUrl ?? attr?.explorerUrl,
        explorerBase,
      );
      lines.push(
        `| ${escapeCell(record.boundary)} | ${escapeCell(record.title)} | ${txCell} | \`${sanitizeCodeSpan(attr?.status ?? '—')}\` | \`${formatWei(attr?.totalFeeWei)}\` | \`${formatWei(attr?.senderDeltaWei)}\` | \`${formatWei(attr?.sponsorBalance?.deltaWei)}\` | ${attr ? String(attr.quotaDrainedOnRevert) : '—'} | \`${sanitizeCodeSpan(attr?.feePayerClass ?? '—')}\` | \`${sanitizeCodeSpan(attr?.evidenceSource ?? '—')}\` | ${record.passed ? 'PASS' : 'FAIL'} |`,
      );
    }
  }

  for (const record of boundaryBRecords) {
    lines.push(
      '',
      `#### ${sanitizeInlineMarkdown(record.boundary)}: ${sanitizeInlineMarkdown(record.title)}`,
    );
    lines.push(`- **Notes:** ${sanitizeInlineMarkdown(record.notes)}`);
    if (record.verdict) {
      lines.push(...renderVerdictChecks(record.verdict));
    }
    if (record.attribution) {
      lines.push('', ...renderAttributionDetails(record.attribution, explorerBase));
    }
  }

  if (otherBoundaries.length > 0) {
    lines.push(
      '',
      '### Additional Boundary Checks',
      '',
      '| Boundary | Scenario | Result | Preflight Verdict | Safe To Broadcast | Tx Receipt / Explorer | Notes |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const record of otherBoundaries) {
      lines.push(renderBoundarySummaryRow(record, explorerBase));
    }
  }

  // 6. Optional Bonus C (Concurrent 1-Slot Race)
  lines.push('', '## 6. Optional Bonus C (Concurrent 1-Slot Race)', '');
  if (!bundle.concurrencyRace) {
    lines.push('Not executed in this bundle (`concurrencyRace` omitted).');
  } else {
    const race = bundle.concurrencyRace;
    lines.push(
      '| Metric | Value |',
      '| --- | --- |',
      `| Same Block | \`${String(race.sameBlock)}\` |`,
      `| Approved Count | \`${race.approvedCount}\` |`,
      `| Winner | ${race.winnerLabel ? `\`${sanitizeCodeSpan(race.winnerLabel)}\`` : 'None'} |`,
      `| Single-Winner Invariant | ${race.invariantHolds ? 'PASS (`approvedCount <= 1`)' : 'VIOLATION (`approvedCount > 1`)'} |`,
      '',
      '| Order | Account / Label | Tx / Explorer | Block | Tx Index | Status | Fee Payer Class | Total Fee (wei) | Sender Delta (wei) | Notes / Error |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    race.entries.forEach((entry, index) => {
      const txCell = formatTxLink(
        entry.txHash,
        entry.report?.explorerUrl,
        explorerBase,
      );
      const blockCell =
        entry.blockNumber !== null ? entry.blockNumber.toString() : '—';
      const txIdxCell =
        entry.transactionIndex !== null ? String(entry.transactionIndex) : '—';
      const detailCell = entry.error
        ? entry.error
        : entry.report?.narrative ?? '—';
      lines.push(
        `| ${index + 1} | ${escapeCell(entry.label)} | ${txCell} | \`${blockCell}\` | \`${txIdxCell}\` | \`${sanitizeCodeSpan(entry.status)}\` | \`${sanitizeCodeSpan(entry.feePayerClass ?? '—')}\` | \`${formatWei(entry.report?.totalFeeWei)}\` | \`${formatWei(entry.report?.senderDeltaWei)}\` | ${escapeCell(detailCell)} |`,
      );
    });
    lines.push(
      '',
      `- **Invariant Analysis:** ${sanitizeInlineMarkdown(race.explanation)}`,
    );
  }

  // 7. Fee-Attribution Write-Up & Reproducible CLI Commands
  lines.push(
    '',
    '## 7. Fee-Attribution Write-Up',
    '',
    'Pharos Type `0x53` native account sponsorship separates sponsor admission (`willPay(PaymentContext)`, selector `0x1e0cf379`) from inner call execution, producing three distinct fee-attribution regimes verified by pre/post wei balance reconciliation:',
    '',
    '1. **Approved Sponsored (`SPONSOR_PAID_SUCCESS`, approved sponsored):** `willPay(ctx)` approves sponsorship and all inner calls succeed. The sponsor pool (`SponsorVault` / sponsor contract) pays `gasUsed * effectiveGasPrice`, while the sender balance delta remains `0 wei`.',
    '2. **App-Revert Sponsor Drain (`SPONSOR_PAID_REVERT_DRAIN`, app-revert sponsor drain):** `willPay(ctx)` approves sponsorship prior to execution, but the inner target contract call reverts at the application layer. Under Pharos `0x53` protocol rules, the sponsor still pays `gasUsed * effectiveGasPrice` (`quotaDrainedOnRevert = true`) and the sender pays `0 wei`. FlightCheck preflight target simulation blocks this before broadcast.',
    '3. **Rejected Sender-Paid (`SENDER_PAID_DIRECT_OR_REJECTED`, rejected sender-paid):** Sponsorship is declined, invalid, or bypassed via direct execution. Either the transaction is rejected pre-inclusion or the sender pays `gasUsed * effectiveGasPrice` directly (`senderDeltaWei = -totalFeeWei`) with no sponsor settlement log.',
    '',
    'When historical `blockNumber - 1` state is unavailable on a non-archive RPC endpoint, FlightCheck reports `evidenceSource = receipt-logs-only` (`INCONCLUSIVE_LOGS_ONLY`) with `null` balance deltas rather than fabricating wei figures.',
    '',
    '### Reproducible CLI Commands',
    '',
    '```bash',
    ...(bundle.reproCommands.length > 0
      ? bundle.reproCommands.map(sanitizeFenceCommand)
      : ['# No CLI reproduction commands supplied']),
    '```',
    '',
  );

  const markdown = lines.join('\n');
  assertNoSecrets(markdown);
  return markdown;
}
