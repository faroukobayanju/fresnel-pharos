# Pharos FlightCheck Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Pharos FlightCheck**, a Track 2 reusable Pre-Broadcast `0x53` Guard SDK, 1-command CLI Boundary Verifier (Boundary A + B + Optional Bonus C + Account B Control -> `SUBMISSION_PROOF.md`), and live Aerospace Telemetry Mission Control Web UI for Pharos Atlantic Testnet (`688689`).

**Architecture:** Three-package pnpm TypeScript monorepo (`packages/sdk`, `packages/cli`, `apps/cockpit`) backed by stateless HTTPS JSON-RPC against Pharos Atlantic Testnet (`688689`). All `willPay(PaymentContext)` (`0x1e0cf379`) ABI encoding, preflight simulation, fee-attribution forensics, concurrency race ordering, and Markdown proof generation live in `packages/sdk`, while `packages/cli` and `apps/cockpit` act as thin, zero-duplication consumers. Native Type `0x53` raw RLP signing is isolated behind a single pluggable `SponsorTxSigner` adapter in `packages/sdk/src/signer0x53.ts`.

**Tech Stack:** Node.js `v24.11.1`, pnpm `11.9.0`, TypeScript 5.8, `viem` 2.x, Vitest 3.x, Next.js 15 (App Router), React 19, Tailwind CSS v4.

**Spec:** `docs/superpowers/specs/2026-12-14-pharos-flightcheck-design.md`

## Global Constraints

- Network: Pharos Atlantic Testnet, Chain ID `688689` (`0xa8231`), Gas Token `PHRS`, Public RPC default `https://atlantic.dplabs-internal.com`, Explorer `https://atlantic.pharosscan.xyz`.
- Verified Atlantic addresses: `FAUCET_SPONSOR = 0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`, `TARGETED_SPONSOR = 0x78e4F60a08118F57b63f063bAC296cC38a4adA66`, `SPONSOR_VAULT = 0x6971878d08a820dcd2ac83a879752788ade4f6c5`, default `REFERENCE_APP = 0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64` (configurable via `PHAROS_TARGET_APP`).
- Exact `willPay` selector: `0x1e0cf379` for 8-field `PaymentContext(uint256 chainId, address sender, uint256 nonce, uint256 gasLimit, uint256 maxFeePerGas, uint256 maxPriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData)`.
- Zero private keys, mnemonics, or `.env` files committed or emitted in reports, logs, or API responses.
- Stateless execution: no database, no user login, no external LLM API keys required.
- All RPC calls route through configurable `PHAROS_RPC_URL` with client-side concurrency/rate pacing safe for the 500 req / 5 min public RPC limit.
- Zero mocked receipts passed off as live Atlantic proofs: every evidence item carries explicit `evidenceSource` metadata.

## Review Focus

1. **Public RPC 429 / 500-req-per-5min rate limit or transient timeout** -> `FlightCheckRpcClient` must pace requests, retry transient 429/5xx with bounded exponential backoff, and surface actionable `PHAROS_RPC_URL` guidance rather than crashing mid-audit (pinned in Task 2).
2. **Non-archive RPC node refusing `eth_getBalance` at `blockNumber - 1`** -> `analyzeFeeAttribution` must gracefully fall back from `archive-state` to `live-snapshot` or `receipt-logs-only` and clearly mark `evidenceSource` without fabricating zero balance deltas (pinned in Task 4).
3. **Private key or `.env` secret accidentally passed in `payerData`, CLI args, or error messages** -> `generateSubmissionProof` and CLI output must redact 64-hex private key strings and verify zero secrets before writing `SUBMISSION_PROOF.md` (pinned in Task 6 & Task 7).
4. **Malformed or adversarial user input sent to Cockpit API routes (`/api/inspect`, `/api/preflight`)** -> API routes must reject non-hex hashes, oversized payloads, invalid addresses, or missing fields with HTTP `400` JSON errors before touching RPC (pinned in Task 8).
5. **Concurrent 1-slot race (Bonus C) where both transactions land in different blocks, revert, or share a nonce error** -> `reconstructRaceOrder` must sort deterministically by `(blockNumber, transactionIndex)`, verify `approvedCount <= 1`, and report exact failure status when both reject or land in separate blocks (pinned in Task 5).

---

## File Structure

- Root:
  - `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.env.example`, `README.md`
- `packages/sdk/`:
  - `src/constants.ts`: Chain config, verified Atlantic addresses, selectors, settlement log topics.
  - `src/types.ts`: Shared TypeScript interfaces (`SponsorCall`, `PaymentContext`, `GuardPolicy`, `GuardVerdict`, `FeeAttributionReport`, `ConcurrencyRaceResult`, `SubmissionProofBundle`, `SponsorTxSigner`).
  - `src/abi.ts`: Exact `willPay(PaymentContext)` ABI, `encodeWillPayCall`, `decodeWillPayCall`, `decodeTargetedSponsorLog`.
  - `src/rpc.ts`: `FlightCheckRpcClient` (rate-paced `viem` public client + historical balance helper + activation check + pool snapshot).
  - `src/preflight.ts`: `runPreflight` (activation check, policy checks, `willPay` `eth_call`, per-call target simulation, gas-cap inflation check).
  - `src/guard.ts`: `withSponsorGuard` 3-line drop-in middleware wrapper with Guard ON/OFF mode.
  - `src/forensics.ts`: `analyzeFeeAttribution` (Wei-level Sender vs. Sponsor reconciliation across live snapshots, archive state, receipts, and settlement logs).
  - `src/concurrency.ts`: `executeConcurrencyRace` & `reconstructRaceOrder` (Optional Bonus C dual-tx 1-slot race + in-block ordering).
  - `src/signer0x53.ts`: `SponsorTxSigner` interface, `Pluggable0x53Signer` adapter, and clear Quickstart envelope hook.
  - `src/report.ts`: `generateSubmissionProof` (renders `SUBMISSION_PROOF.md` + redacted JSON bundle).
  - `src/index.ts`: Clean public barrel export.
- `packages/cli/`:
  - `src/index.ts`: Argument router (`preflight`, `inspect`, `monitor`, `verify`).
  - `src/commands/{preflight,inspect,monitor,verify}.ts`: Focused command handlers.
  - `src/format.ts`: High-contrast ANSI telemetry tables and `--json` mode.
- `apps/cockpit/`:
  - `src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx`: Aerospace Telemetry Mission Control shell (`Instant Audit Mode` <-> `Live Fire Mode`).
  - `src/app/api/{inspect,preflight,pool}/route.ts`: Stateless validated API routes talking live to Atlantic RPC.
  - `src/components/{TopTelemetryBar,PreflightSimulator,FeeAttributionXRay,ConcurrencyRaceLab,ProofBundlePanel}.tsx`: 5 focused visual cockpit panels.
  - `src/data/verifiedRun.ts`: Real confirmed Atlantic Testnet hashes (seeded with verified live Atlantic txs; updated after A/B/C run).

---

### Task 1: Monorepo Scaffold, Constants, Shared Types & `willPay` ABI Parity

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.env.example`
- Create: `packages/sdk/package.json`, `packages/sdk/tsconfig.json`, `packages/sdk/vitest.config.ts`
- Create: `packages/sdk/src/constants.ts`, `packages/sdk/src/types.ts`, `packages/sdk/src/abi.ts`
- Test: `packages/sdk/test/abi.test.ts`

**Interfaces:**
- Consumes: `viem` (`encodeFunctionData`, `decodeFunctionData`, `decodeAbiParameters`, `toFunctionSelector`)
- Produces:
  - `PHAROS_ATLANTIC` (`chainId: 688689`, `rpcUrl`, `explorerUrl`, `contracts: { faucetSponsor, targetedSponsor, sponsorVault, defaultReferenceApp }`, `willPaySelector: '0x1e0cf379'`, `targetedSponsorLogTopic0`)
  - Types in `packages/sdk/src/types.ts`: `Hex`, `Address`, `SponsorCall`, `PaymentContext`, `CheckSeverity`, `PreflightCheck`, `GuardPolicy`, `GuardVerdict`, `BalanceDelta`, `FeePayerClass`, `EvidenceSource`, `FeeAttributionReport`, `RaceEntry`, `ConcurrencyRaceResult`, `AccountSnapshot`, `BoundaryRecord`, `SubmissionProofBundle`
  - Functions in `packages/sdk/src/abi.ts`:
    - `WILL_PAY_ABI` (const ABI array)
    - `encodeWillPayCall(ctx: PaymentContext): Hex`
    - `decodeWillPayCall(data: Hex): PaymentContext`
    - `decodeTargetedSponsorLog(log: { address: Address; topics: Hex[]; data: Hex }): { sponsor: Address; sender: Address; target: Address; feeOrFlag: bigint; gasLimit: bigint } | null`

- [ ] **Step 1: Initialize git repo & pnpm monorepo workspace files**
  Create root `package.json` (scripts: `test`, `build`, `dev`, `cli`), `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `tsconfig.base.json` (strict ES2022/NodeNext), `.gitignore` (explicitly ignoring `.env`, `.env.*`, `!.env.example`, `node_modules`, `dist`, `.next`), `.env.example` (only placeholder variable names: `PHAROS_RPC_URL`, `PHAROS_TARGET_APP`, `ACCOUNT_A_PRIVATE_KEY`, `ACCOUNT_B_PRIVATE_KEY`, `ACCOUNT_C_PRIVATE_KEY`, `BONUS_C_ACCOUNT_1_PRIVATE_KEY`, `BONUS_C_ACCOUNT_2_PRIVATE_KEY`), and `packages/sdk/package.json` (`viem`, `vitest`, `typescript`). Run `git init` and `pnpm install`.

- [ ] **Step 2: Write the failing ABI parity test**
  Create `packages/sdk/test/abi.test.ts` asserting:
  1. `encodeWillPayCall(sampleCtx)` starts with the exact live selector `0x1e0cf379`.
  2. Round-tripping the exact 8-field `PaymentContext` observed in Atlantic tx `0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93` (`chainId: 688689n`, `sender: '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7'`, `nonce: 1n`, `gasLimit: 150000n`, `maxFeePerGas: 10000000000n`, `maxPriorityFeePerGas: 0n`, `calls: [{ to: '0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64', value: 0n, data: '0xa0712d680000000000000000000000000000000000000000000000000000000000000005' }]`, `payerData: '0x'`) via `decodeWillPayCall(encodeWillPayCall(ctx))` preserves all 8 fields identically.
  3. `decodeTargetedSponsorLog` decodes `topic0 = 0xb0cea34ae7776e233b4853d167b84e1b3c2cf280c406f3686b704fe85a9cf47b`, returning exact `sender`, `target`, and `gasLimit = 147884n`, and returns `null` for unrelated logs.

- [ ] **Step 3: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/sdk test`
  Expected: FAIL with missing module `../src/abi`.

- [ ] **Step 4: Implement `constants.ts`, `types.ts`, and `abi.ts` in `packages/sdk/src/`**
  Define exact Atlantic constants, all shared interfaces, `WILL_PAY_ABI` using `viem` tuple encoding matching selector `0x1e0cf379`, and `decodeTargetedSponsorLog`.

- [ ] **Step 5: Run test to verify it passes**
  Run: `pnpm --filter @pharos-flightcheck/sdk test`
  Expected: PASS (all 3 ABI assertions green).

- [ ] **Step 6: Commit**
  Run: `git add . && git commit -m "feat(sdk): scaffold monorepo, Atlantic constants, types, and 0x1e0cf379 willPay ABI"`

---

### Task 2: Rate-Paced Atlantic RPC Client, Activation Probe & Pool Telemetry

**Files:**
- Create: `packages/sdk/src/rpc.ts`
- Test: `packages/sdk/test/rpc.test.ts`

**Interfaces:**
- Consumes: `PHAROS_ATLANTIC`, `Address`, `Hex` from Task 1
- Produces:
  - `export interface RpcClientOptions { rpcUrl?: string; maxRequestsPerWindow?: number; windowMs?: number; maxRetries?: number; fetchFn?: typeof fetch }`
  - `export interface ActivationStatus { address: Address; isActivated: boolean; nonce: bigint; balanceWei: bigint; reason: string }`
  - `export interface SponsorPoolSnapshot { blockNumber: bigint; rpcUrl: string; faucetSponsor: { address: Address; balanceWei: bigint; hasCode: boolean }; targetedSponsor: { address: Address; balanceWei: bigint; hasCode: boolean }; sponsorVault: { address: Address; balanceWei: bigint; hasCode: boolean } }`
  - `export class FlightCheckRpcClient` with methods:
    - `request<T>(method: string, params?: unknown[]): Promise<T>` (rate-paced + bounded exponential retry on HTTP 429 / 5xx; actionable error naming `PHAROS_RPC_URL` on exhaustion)
    - `getBlockNumber(): Promise<bigint>`
    - `getBalance(address: Address, blockTag?: bigint | 'latest'): Promise<bigint>`
    - `getTransactionCount(address: Address): Promise<bigint>`
    - `getCode(address: Address): Promise<Hex>`
    - `call(tx: { from?: Address; to: Address; data: Hex; value?: bigint; gas?: bigint }): Promise<{ ok: true; returnData: Hex } | { ok: false; error: string; revertData?: Hex }>`
    - `estimateGas(tx: { from: Address; to: Address; data: Hex; value?: bigint }): Promise<{ ok: true; gas: bigint } | { ok: false; error: string }>`
    - `getTransactionByHash(hash: Hex): Promise<Record<string, unknown> | null>`
    - `getTransactionReceipt(hash: Hex): Promise<Record<string, unknown> | null>`
    - `checkActivation(address: Address): Promise<ActivationStatus>` (checks on-chain nonce > 0 or non-zero balance / account state so "Activate once, run gasless after" is explicitly verified)
    - `getSponsorPoolSnapshot(): Promise<SponsorPoolSnapshot>`

- [ ] **Step 1: Write the failing RPC & rate-limit retry tests**
  Create `packages/sdk/test/rpc.test.ts` using an injected mock `fetchFn` testing:
  1. HTTP `429` twice followed by `200` retries cleanly and returns the parsed JSON-RPC result.
  2. Persistent HTTP `429` beyond `maxRetries` throws an error explicitly mentioning `PHAROS_RPC_URL` (Review Focus #1).
  3. `checkActivation` marks an address with `nonce === 0n` and `balanceWei === 0n` as `isActivated: false` with a clear activation guidance reason, and an address with `nonce > 0n` (or `balanceWei > 0n`) as `isActivated: true`.
  4. `getSponsorPoolSnapshot` queries `FaucetSponsor`, `TargetedSponsor`, and `SponsorVault` balances + bytecode cleanly.

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/rpc.test.ts`
  Expected: FAIL with missing module `../src/rpc`.

- [ ] **Step 3: Implement `FlightCheckRpcClient` in `packages/sdk/src/rpc.ts`**
  Use native `fetch` (Node 24 built-in) for lightweight JSON-RPC 2.0 requests with sliding-window pacing (default 450 req / 5 min safety buffer under Atlantic's 500 limit), retry on HTTP 429/502/503/504, and hex/bigint conversion helpers.

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/rpc.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  Run: `git add packages/sdk/src/rpc.ts packages/sdk/test/rpc.test.ts && git commit -m "feat(sdk): add rate-paced Atlantic RPC client, activation check, and pool telemetry"`

---

### Task 3: Pre-Broadcast `0x53` Preflight Firewall & 3-Line `withSponsorGuard` Wrapper

**Files:**
- Create: `packages/sdk/src/preflight.ts`, `packages/sdk/src/guard.ts`
- Test: `packages/sdk/test/preflight.test.ts`, `packages/sdk/test/guard.test.ts`

**Interfaces:**
- Consumes: `PaymentContext`, `GuardPolicy`, `GuardVerdict`, `PreflightCheck`, `encodeWillPayCall`, `FlightCheckRpcClient` from Tasks 1–2
- Produces:
  - `runPreflight(rpc: FlightCheckRpcClient, sponsor: Address, ctx: PaymentContext, policy?: GuardPolicy): Promise<GuardVerdict>`
    - Evaluates 7 deterministic checks in order:
      1. `chain-id`: `ctx.chainId === 688689n`
      2. `sender-activation`: `rpc.checkActivation(ctx.sender)`
      3. `value-isolation`: blocks unauthorized nonzero `call.value` unless `policy.allowNonZeroValue === true`
      4. `target-selector-allowlist`: validates each `call.to` and 4-byte selector against optional `policy.allowedTargets` / `policy.allowedSelectors`
      5. `payer-data-identity`: detects `payerData` spoofing when `payerData` encodes a different address than `ctx.sender` (Boundary A protection!)
      6. `gas-sizing`: compares `ctx.gasLimit` against `policy.maxGasLimit` (default `500_000n`) AND against `rpc.estimateGas` (flags >3x gas-limit inflation lockups!)
      7. `willpay-and-target-sim`: simulates `willPay(ctx)` (`0x1e0cf379`) via `eth_call` AND simulates each `call` in `ctx.calls` via `eth_call` (catching app-level reverts like `mint(0)` BEFORE broadcast so zero sponsor quota is drained!)
    - Returns `{ verdict: 'ALLOW' | 'BLOCK' | 'WARN', safeToBroadcast: boolean, estimatedQuotaRisk: 'NONE' | 'SPONSOR_REVERT_DRAIN' | 'SENDER_REJECTION_FEE' | 'GAS_LOCKUP', checks: PreflightCheck[], estimatedGas?: bigint, summary: string }`.
  - `withSponsorGuard<TClient extends SponsorBroadcastClient>(client: TClient, options: { rpc: FlightCheckRpcClient; sponsor: Address; policy?: GuardPolicy; mode?: 'enforce' | 'bypass'; onVerdict?: (v: GuardVerdict) => void }): GuardedSponsorClient<TClient>`
    - In `'enforce'` mode: runs `runPreflight`, throws `SponsorGuardBlockedError(verdict)` without calling `client.sendSponsoredTransaction` when `!verdict.safeToBroadcast`.
    - In `'bypass'` mode (for Guard OFF comparison theatre): runs `runPreflight`, fires `onVerdict`, and forwards the transaction so on-chain revert drain can be demonstrated intentionally.

- [ ] **Step 1: Write failing tests for `runPreflight` and `withSponsorGuard`**
  Create `packages/sdk/test/preflight.test.ts` covering all 6 scenarios:
  1. Valid `mint(5)` call with activated sender, `willPay` returning `true` (`0x...01`), target `eth_call` succeeding, gas within cap -> `verdict: 'ALLOW'`, `safeToBroadcast: true`.
  2. App-level revert (`mint(0)` target `eth_call` reverting while `willPay` returns `true`) -> `verdict: 'BLOCK'`, `estimatedQuotaRisk: 'SPONSOR_REVERT_DRAIN'`.
  3. Account C spoofing Account A's address inside `payerData` -> `verdict: 'BLOCK'` on `payer-data-identity`.
  4. Inflated `gasLimit` exceeding `policy.maxGasLimit` or >3x `estimateGas` -> `verdict: 'BLOCK'`, `estimatedQuotaRisk: 'GAS_LOCKUP'`.
  5. Unauthorized nonzero `call.value` or disallowed target/selector -> `verdict: 'BLOCK'`.
  6. Unactivated sender (`nonce === 0n`, `balance === 0n`) -> `verdict: 'BLOCK'` on `sender-activation`.
  Create `packages/sdk/test/guard.test.ts` verifying `withSponsorGuard` blocks broadcast (`sendSponsoredTransaction` called 0 times) in `enforce` mode on `mint(0)`, and forwards broadcast (called 1 time) when valid or when `mode: 'bypass'`.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/preflight.test.ts test/guard.test.ts`
  Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `preflight.ts` and `guard.ts`**
  Keep every check pure, self-explanatory, and returning concrete remediation advice in plain English.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/preflight.test.ts test/guard.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  Run: `git add packages/sdk/src/preflight.ts packages/sdk/src/guard.ts packages/sdk/test/preflight.test.ts packages/sdk/test/guard.test.ts && git commit -m "feat(sdk): implement 0x53 preflight firewall and 3-line withSponsorGuard wrapper"`

---

### Task 4: Wei-Level Fee-Attribution Forensics X-Ray Engine

**Files:**
- Create: `packages/sdk/src/forensics.ts`
- Test: `packages/sdk/test/forensics.test.ts`

**Interfaces:**
- Consumes: `FlightCheckRpcClient`, `decodeTargetedSponsorLog`, `decodeWillPayCall`, `FeeAttributionReport`, `PHAROS_ATLANTIC` from Tasks 1–2
- Produces:
  - `export interface AttributionSnapshots { senderBeforeWei: bigint; senderAfterWei: bigint; sponsorVaultBeforeWei?: bigint; sponsorVaultAfterWei?: bigint }`
  - `analyzeFeeAttribution(rpc: FlightCheckRpcClient, txHash: Hex, options?: { snapshots?: AttributionSnapshots; knownSponsors?: Address[] }): Promise<FeeAttributionReport>`
    - Fetches tx (`eth_getTransactionByHash`) and receipt (`eth_getTransactionReceipt`).
    - Computes `gasUsed`, `effectiveGasPrice`, `totalFeeWei = gasUsed * effectiveGasPrice`, `status ('success' | 'reverted')`, `blockNumber`, `transactionIndex`, `txType`.
    - Decodes settlement log (`decodeTargetedSponsorLog`) AND checks tx fields (`payer` / `sponsor` if returned by RPC) AND decodes `willPay` calldata if tx was a direct call to a sponsor (`0x1e0cf379`).
    - Resolves pre/post balances in priority order:
      1. Caller-supplied `options.snapshots` (`evidenceSource: 'live-snapshot'`)
      2. Archive lookup `eth_getBalance(addr, blockNumber - 1n)` vs `eth_getBalance(addr, blockNumber)` (`evidenceSource: 'archive-state'`)
      3. Graceful fallback if node lacks archive state (`evidenceSource: 'receipt-logs-only'`, never inventing zero balance deltas! — Review Focus #2)
    - Classifies exact `feePayerClass`:
      - `'SPONSOR_PAID_SUCCESS'` (sponsor log/delta matches fee, sender delta `=== 0n`, `status === 'success'`)
      - `'SPONSOR_PAID_REVERT_DRAIN'` (sponsor covered gas on a reverted tx -> proves Pharos app-revert quota drain rule!)
      - `'SENDER_PAID_DIRECT_OR_REJECTED'` (sender balance dropped by `totalFeeWei` + value)
      - `'INCONCLUSIVE_LOGS_ONLY'` (when neither snapshot nor archive balance is available, reports log evidence honestly)

- [ ] **Step 1: Write failing forensics tests**
  Create `packages/sdk/test/forensics.test.ts` testing:
  1. Sponsored success (modeled directly on live Atlantic tx `0x4e17d5bf...359b`: sender had `1 wei` before and `1 wei` after, `TargetedSponsor` emitted Log 0, `totalFeeWei = 97262n * 1000000000n`) -> `feePayerClass: 'SPONSOR_PAID_SUCCESS'`, `senderDeltaWei: 0n`, `sponsorDeltaMatchesFee: true`.
  2. Sponsored app-level revert (`status: '0x0'`, sender balance unchanged, sponsor log present) -> `feePayerClass: 'SPONSOR_PAID_REVERT_DRAIN'`, `quotaDrainedOnRevert: true`.
  3. Rejected or direct self-paid `willPay` call (sender balance dropped by `totalFeeWei`, no sponsor settlement) -> `feePayerClass: 'SENDER_PAID_DIRECT_OR_REJECTED'`.
  4. Non-archive RPC error on `blockNumber - 1` -> gracefully returns `evidenceSource: 'receipt-logs-only'` without throwing or fabricating `0n` deltas (Review Focus #2).

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/forensics.test.ts`
  Expected: FAIL with missing module `../src/forensics`.

- [ ] **Step 3: Implement `analyzeFeeAttribution` in `packages/sdk/src/forensics.ts`**
  Include explorer links (`https://atlantic.pharosscan.xyz/tx/<hash>`) and human-readable narrative explanation suitable for both the Web X-Ray panel and `SUBMISSION_PROOF.md`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/forensics.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  Run: `git add packages/sdk/src/forensics.ts packages/sdk/test/forensics.test.ts && git commit -m "feat(sdk): implement Wei-level fee-attribution forensics engine"`

---

### Task 5: Optional Bonus C Concurrency Race Engine & Pluggable `0x53` Signer Adapter

**Files:**
- Create: `packages/sdk/src/concurrency.ts`, `packages/sdk/src/signer0x53.ts`
- Test: `packages/sdk/test/concurrency.test.ts`

**Interfaces:**
- Consumes: `FlightCheckRpcClient`, `analyzeFeeAttribution`, `PaymentContext`, `ConcurrencyRaceResult`, `RaceEntry` from Tasks 1–4
- Produces:
  - `reconstructRaceOrder(entries: Array<{ label: string; report: FeeAttributionReport }>): ConcurrencyRaceResult`
    - Sorts deterministically by `(blockNumber asc, transactionIndex asc)`.
    - Computes `sameBlock: boolean`, `approvedCount: number`, `winnerLabel: string | null`, `invariantHolds: boolean` (`approvedCount <= 1`), and plain-English ordering explanation.
  - `executeConcurrencyRace(params: { rpc: FlightCheckRpcClient; broadcastA: () => Promise<Hex>; broadcastB: () => Promise<Hex>; waitForReceipt: (hash: Hex) => Promise<void> }): Promise<ConcurrencyRaceResult>`
    - Fires `Promise.allSettled([broadcastA(), broadcastB()])` simultaneously, collects settled hashes/rejections, runs `analyzeFeeAttribution` on confirmed txs, and returns `reconstructRaceOrder`.
  - `export interface SponsorTxEnvelopeInput { ctx: PaymentContext; sponsor: Address; privateKey: Hex }`
  - `export interface SponsorTxSigner { readonly mode: 'quickstart-rlp' | 'custom-rpc'; signSponsoredTx(input: SponsorTxEnvelopeInput): Promise<Hex> }`
  - `create0x53Signer(config?: { customSerializer?: (input: SponsorTxEnvelopeInput) => Promise<Hex> }): SponsorTxSigner`
    - Isolates the Pharos v18.0 native `0x53` RLP envelope encoding in ONE file; if invoked without a configured serializer or Pharos Quickstart envelope, throws `Missing0x53EnvelopeError` explaining the exact single-function drop-in point once the registrant Quickstart arrives.

- [ ] **Step 1: Write failing concurrency & signer tests**
  Create `packages/sdk/test/concurrency.test.ts` testing:
  1. Two txs landing in the same block (`block 34645000`, tx B at index `1` sponsored success, tx A at index `4` reverted/rejected) -> orders B before A, `sameBlock: true`, `approvedCount: 1`, `winnerLabel: 'Account 2'`, `invariantHolds: true`.
  2. Violation case where both are approved (`approvedCount: 2`) -> `invariantHolds: false` flagged loudly.
  3. Edge case where txs land in different blocks or both reject -> deterministic ordering, `sameBlock: false` / `approvedCount: 0`, `invariantHolds: true`, clear status note (Review Focus #5).
  4. `create0x53Signer` delegates cleanly when `customSerializer` is supplied and throws actionable `Missing0x53EnvelopeError` when unset.

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/concurrency.test.ts`
  Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `concurrency.ts` and `signer0x53.ts`**
  Include a clear inline comment in `signer0x53.ts` showing the exact byte layout slot where the Pharos Quickstart `0x53` serializer plugs in.

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/concurrency.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  Run: `git add packages/sdk/src/concurrency.ts packages/sdk/src/signer0x53.ts packages/sdk/test/concurrency.test.ts && git commit -m "feat(sdk): add Bonus C concurrency race reconstructor and pluggable 0x53 signer adapter"`

---

### Task 6: Deterministic `SUBMISSION_PROOF.md` Generator, Secret Redactor & SDK Barrel Export

**Files:**
- Create: `packages/sdk/src/report.ts`, `packages/sdk/src/index.ts`
- Test: `packages/sdk/test/report.test.ts`

**Interfaces:**
- Consumes: `SubmissionProofBundle`, `FeeAttributionReport`, `ConcurrencyRaceResult`, `AccountSnapshot`, `PHAROS_ATLANTIC` from Tasks 1–5
- Produces:
  - `assertNoSecrets(content: string): void` (throws if raw private key patterns `PRIVATE_KEY=...` or unredacted 64-hex secret env assignments appear; distinguishes public tx hashes by context so valid `0x` tx hashes pass!)
  - `generateSubmissionProofMarkdown(bundle: SubmissionProofBundle): string`
    - Generates judge-ready `SUBMISSION_PROOF.md` containing every Submission Form requirement:
      1. Network & Sponsor Contracts table (`688689`, `FaucetSponsor`, `TargetedSponsor`, `SponsorVault`).
      2. Initial Account & Quota Snapshots table (Accounts A, B, C).
      3. **Account B Control Transaction** section with clickable `atlantic.pharosscan.xyz/tx/...` link and fee-attribution proof.
      4. **Boundary A (Identity & Call Isolation)** table + preflight block verdicts + receipts.
      5. **Boundary B (Fee Attribution & Quota Accounting)** reconciliation table (Sender delta vs. Sponsor delta vs. Total fee vs. Verdict).
      6. **Optional Bonus C (Concurrent 1-Slot Race)** in-block execution order table.
      7. **Fee-Attribution Write-Up** summarizing protocol distinctions (approved sponsored vs. app-revert sponsor drain vs. rejected sender-paid) and exact reproducible CLI commands.
  - `packages/sdk/src/index.ts`: Exports all public constants, types, ABI helpers, RPC client, preflight, guard, forensics, concurrency, signer, and report functions.

- [ ] **Step 1: Write failing report & secret-hygiene tests**
  Create `packages/sdk/test/report.test.ts` testing:
  1. `generateSubmissionProofMarkdown(sampleBundle)` includes Account B public address, Atlantic Explorer links, Initial Snapshots, Boundary A, Boundary B, Bonus C order table, and Fee-Attribution Write-Up.
  2. `assertNoSecrets` allows valid 32-byte transaction hashes (`https://atlantic.pharosscan.xyz/tx/0x...`) while throwing immediately on `ACCOUNT_A_PRIVATE_KEY=0x...` or `PRIVATE_KEY: 0x...` leaks (Review Focus #3).

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/sdk test test/report.test.ts`
  Expected: FAIL with missing module `../src/report`.

- [ ] **Step 3: Implement `report.ts` and `index.ts`**

- [ ] **Step 4: Run full SDK test suite & TypeScript build**
  Run: `pnpm --filter @pharos-flightcheck/sdk test && pnpm --filter @pharos-flightcheck/sdk build`
  Expected: PASS (all SDK unit tests green, clean `dist/` compile).

- [ ] **Step 5: Commit**
  Run: `git add packages/sdk/src/report.ts packages/sdk/src/index.ts packages/sdk/test/report.test.ts && git commit -m "feat(sdk): add SUBMISSION_PROOF.md generator, secret guard, and public barrel export"`

---

### Task 7: Reusable 1-Command CLI (`packages/cli`)

**Files:**
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/vitest.config.ts`
- Create: `packages/cli/src/index.ts`, `packages/cli/src/format.ts`
- Create: `packages/cli/src/commands/preflight.ts`, `packages/cli/src/commands/inspect.ts`, `packages/cli/src/commands/monitor.ts`, `packages/cli/src/commands/verify.ts`
- Test: `packages/cli/test/cli.test.ts`

**Interfaces:**
- Consumes: `@pharos-flightcheck/sdk` (`FlightCheckRpcClient`, `runPreflight`, `analyzeFeeAttribution`, `executeConcurrencyRace`, `generateSubmissionProofMarkdown`, `assertNoSecrets`, `PHAROS_ATLANTIC`)
- Produces:
  - Binary `pharos-flightcheck` supporting 4 subcommands (+ `--json` and `--rpc <url>` flags):
    - `pharos-flightcheck monitor` -> live `FaucetSponsor`, `TargetedSponsor`, and `SponsorVault` telemetry.
    - `pharos-flightcheck inspect <txHash>` -> live Wei-level Fee-Attribution X-Ray for any Atlantic tx hash.
    - `pharos-flightcheck preflight --sender <addr> --target <addr> --data <hex> [--gas <n>] [--value <n>] [--payer-data <hex>] [--sponsor <addr>]` -> live pre-broadcast guard verdict with exit code `0` on ALLOW and `2` on BLOCK.
    - `pharos-flightcheck verify [--dry-run] [--out SUBMISSION_PROOF.md]` -> in `--dry-run` mode, runs read-only Atlantic simulation of Boundary A/B + live inspection of verified Atlantic txs; in live mode (with local `.env` A/B/C keys + configured `signer0x53`), runs full Warmup + Boundary A + Boundary B + Bonus C + Account B Control and writes `SUBMISSION_PROOF.md` + `evidence/receipts.json` (never printing private keys!).

- [ ] **Step 1: Write failing CLI tests**
  Create `packages/cli/test/cli.test.ts` testing:
  1. Arg parsing & help output when invoked with `--help` or unknown subcommand (exit code `1`).
  2. `formatGuardVerdict` and `formatAttributionReport` produce clean structured text AND valid JSON when `--json` is passed (BigInt serialized safely as strings).
  3. `verify` command refuses to echo env private keys into stdout or output files (Review Focus #3).

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/cli test`
  Expected: FAIL with missing modules.

- [ ] **Step 3: Implement CLI commands and ANSI telemetry formatter**
  Keep dependencies zero beyond `@pharos-flightcheck/sdk` (use Node 24's built-in `util.parseArgs` — zero extra CLI bloat!).

- [ ] **Step 4: Run CLI tests & build**
  Run: `pnpm --filter @pharos-flightcheck/cli test && pnpm --filter @pharos-flightcheck/cli build`
  Expected: PASS.

- [ ] **Step 5: Commit**
  Run: `git add packages/cli && git commit -m "feat(cli): add zero-bloat pharos-flightcheck CLI (monitor, inspect, preflight, verify)"`

---

### Task 8: Mission Control Web Cockpit — Next.js 15 App, Live Atlantic API Routes & Verified Audit Dataset

**Files:**
- Create: `apps/cockpit/package.json`, `apps/cockpit/tsconfig.json`, `apps/cockpit/next.config.ts`, `apps/cockpit/postcss.config.mjs`, `apps/cockpit/vitest.config.ts`
- Create: `apps/cockpit/src/lib/validation.ts`
- Create: `apps/cockpit/src/app/api/pool/route.ts`, `apps/cockpit/src/app/api/inspect/route.ts`, `apps/cockpit/src/app/api/preflight/route.ts`
- Create: `apps/cockpit/src/data/verifiedRun.ts`
- Test: `apps/cockpit/test/api-routes.test.ts`

**Interfaces:**
- Consumes: `@pharos-flightcheck/sdk` (`FlightCheckRpcClient`, `runPreflight`, `analyzeFeeAttribution`, `PHAROS_ATLANTIC`, `generateSubmissionProofMarkdown`)
- Produces:
  - `GET /api/pool` -> returns live `SponsorPoolSnapshot` JSON (BigInts stringified) from Atlantic RPC.
  - `GET /api/inspect?txHash=0x...` -> validates strict 66-char `0x` txHash, runs live `analyzeFeeAttribution` against Atlantic RPC, returns JSON.
  - `POST /api/preflight` -> validates `{ sponsor, ctx, policy }` input strictly via `validation.ts`, runs live `runPreflight` against Atlantic RPC (zero keys required!), returns `GuardVerdict` JSON.
  - `VERIFIED_ATLANTIC_SAMPLES` in `apps/cockpit/src/data/verifiedRun.ts`: real confirmed Atlantic Testnet tx hashes (`0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b`, `0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93`, `0xc3a6b4da5f50078fd7584b54e216be7d604d9c66ecdc1f57b01ccc43cace8f28`) plus structured Attack Presets (`mint(5)` Valid, `mint(0)` App-Revert Drain, Account C `payerData` Spoof, Gas-Cap Inflation, Nonzero Value Injection) — ready to swap in our own A/B/C proof bundle the moment our pack arrives!

- [ ] **Step 1: Scaffold `apps/cockpit` Next.js 15 + Tailwind v4 package**
  Create `apps/cockpit/package.json`, `next.config.ts` (`transpilePackages: ['@pharos-flightcheck/sdk']`), `tsconfig.json`, `postcss.config.mjs`, and run `pnpm install`.

- [ ] **Step 2: Write failing API input-validation tests**
  Create `apps/cockpit/test/api-routes.test.ts` testing (Review Focus #4):
  1. `GET /api/inspect?txHash=not-a-hash` returns HTTP `400` with `{ error: 'Invalid transaction hash...' }` without touching RPC.
  2. `POST /api/preflight` with malformed address, negative gasLimit, or missing `calls` returns HTTP `400` JSON.
  3. `serializeJsonSafe` cleanly serializes nested `bigint` values as decimal strings without throwing `TypeError: Do not know how to serialize a BigInt`.

- [ ] **Step 3: Run test to verify it fails**
  Run: `pnpm --filter @pharos-flightcheck/cockpit test`
  Expected: FAIL with missing modules.

- [ ] **Step 4: Implement `validation.ts`, the 3 API routes, and `verifiedRun.ts`**

- [ ] **Step 5: Run test to verify it passes**
  Run: `pnpm --filter @pharos-flightcheck/cockpit test`
  Expected: PASS.

- [ ] **Step 6: Commit**
  Run: `git add apps/cockpit && git commit -m "feat(cockpit): scaffold Next.js 15 app, validated live Atlantic API routes, and verified dataset"`

---

### Task 9: Aerospace Telemetry Mission Control UI, Root README & End-to-End Verification

**Files:**
- Create: `apps/cockpit/src/app/globals.css`, `apps/cockpit/src/app/layout.tsx`, `apps/cockpit/src/app/page.tsx`
- Create: `apps/cockpit/src/components/TopTelemetryBar.tsx`
- Create: `apps/cockpit/src/components/PreflightSimulator.tsx`
- Create: `apps/cockpit/src/components/FeeAttributionXRay.tsx`
- Create: `apps/cockpit/src/components/ConcurrencyRaceLab.tsx`
- Create: `apps/cockpit/src/components/ProofBundlePanel.tsx`
- Create: `README.md`

**Interfaces:**
- Consumes: `/api/pool`, `/api/inspect`, `/api/preflight`, `VERIFIED_ATLANTIC_SAMPLES`, `@pharos-flightcheck/sdk` types & `generateSubmissionProofMarkdown`
- Produces:
  - Complete Aerospace Telemetry Mission Control interface:
    - **Design System (`globals.css` + `layout.tsx`):** Obsidian canvas (`#06090F`), elevated graphite telemetry surfaces (`#0D131F`), crisp 1px slate hairlines (`#1E293B`), JetBrains Mono data readouts + Space Grotesk display headings, semantic status accents (Emerald `#10B981` ALLOW/SPONSOR-PAID, Amber `#F59E0B` WARN/REVERT-DRAIN, Crimson `#EF4444` BLOCK/SPOOF, Cyan `#06B6D4` LIVE-RPC/ACCOUNT-B CONTROL). Zero generic purple Web3 gradients.
    - **`TopTelemetryBar`:** Live Atlantic Testnet (`688689`) block height, live `SponsorVault` / `FaucetSponsor` / `TargetedSponsor` balances via `/api/pool`, and **`Instant Audit Mode` <-> `Live Fire Mode`** toggle.
    - **`PreflightSimulator`:** Interactive **Guard ON vs. Guard OFF** split toggle, 1-click attack/boundary presets (`Valid mint(5)`, `App-Revert mint(0)`, `Account C payerData Spoof`, `Gas-Cap Inflation`, `Nonzero Value`), live editable **8-Field `PaymentContext` Inspector**, live `/api/preflight` simulation run with 7-check pass/fail telemetry rail and estimated quota-risk badge.
    - **`FeeAttributionXRay`:** Input bar to paste *any* Atlantic Testnet tx hash (plus 1-click chips for real verified Atlantic transactions), live `/api/inspect` fetch, visual **Sponsor vs. Sender Wei-Flow Waterfall**, decoded Log 0 settlement payload, `evidenceSource` badge, and clickable `atlantic.pharosscan.xyz` verification link.
    - **`ConcurrencyRaceLab`:** Bonus C visual **In-Block Slot Race Timeline** showing Account 1 vs. Account 2 concurrent submission -> reconstructed `(blockNumber, transactionIndex)` order -> single-slot winner invariant (`approved <= 1`) alongside the **Account B Control Rail** proving uninterrupted isolation.
    - **`ProofBundlePanel`:** Boundary A / Boundary B / Bonus C / Account B Control readiness matrix, 3-line SDK integration snippet (`withSponsorGuard`), and 1-click **Preview / Copy / Download `SUBMISSION_PROOF.md`**.
  - **`README.md`:** Concise, judge-first guide covering architecture diagram, 3-line SDK usage, CLI commands, reproducible Boundary A/B/C steps, `PharosNetwork/examples` integration notes, and security hygiene guarantee.

- [ ] **Step 1: Implement `globals.css`, `layout.tsx`, and the 5 Mission Control components**
  Keep every component focused, responsive, keyboard-accessible, with zero mocked/hardcoded fake tx outcomes (clearly distinguish live Atlantic RPC reads vs. pending A/B/C registrant run status).

- [ ] **Step 2: Wire `apps/cockpit/src/app/page.tsx` and write root `README.md`**

- [ ] **Step 3: Run full monorepo tests and production build verification**
  Run: `pnpm test && pnpm build`
  Expected: PASS across `packages/sdk`, `packages/cli`, and `apps/cockpit` with zero TypeScript errors, zero Next.js build errors, and zero secret leaks (`git status` shows no `.env`).

- [ ] **Step 4: Commit**
  Run: `git add apps/cockpit README.md && git commit -m "feat(cockpit): build Aerospace Telemetry Mission Control UI and judge-ready README"`

---

## Post-Registration Activation Checklist (When Your Pharos A/B/C Pack + Quickstart Arrive)

1. Drop the exact Pharos v18.0 Type `0x53` RLP serializer from the Discord/TG Quickstart into `packages/sdk/src/signer0x53.ts`.
2. Copy `.env.example` -> `.env` locally (gitignored) with your assigned A/B/C keys and dedicated `PHAROS_RPC_URL` (ZAN/Alchemy).
3. Run `pnpm cli verify --out SUBMISSION_PROOF.md` to execute Warmup + Boundary A + Boundary B + Optional Bonus C + Account B Control live on Atlantic Testnet (`688689`).
4. Update `apps/cockpit/src/data/verifiedRun.ts` with our freshly confirmed tx hashes, verify visually in browser, push to GitHub, and submit the repo URL + commit hash + Account B address on https://forms.gle/MZh3wVj4VYKg8qb36.
