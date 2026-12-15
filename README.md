# Fresnel

> **Fresnel is a pre-broadcast Type `0x53` firewall, native canonical RLP signer, and wei-level fee-attribution toolkit that stops reverting, spoofed, or mis-sized Pharos sponsored transactions from draining sponsor quotas before a single wei hits the chain.**

Built for **Track 2 (Preflight Guard, Diagnostics, or Pool Monitor)** of the *Build Gasless on Pharos* challenge on Pharos Atlantic Testnet (`688689`, `v0.19.0`, Starter Kit `v0.20.0`).

- **Live Cockpit (Vercel):** https://fresnel-pharos.vercel.app ([Mission Control](https://fresnel-pharos.vercel.app/cockpit) | [SDK & ABI Reference](https://fresnel-pharos.vercel.app/sdk))
- **59s 1080p30 Demo Video:** https://github.com/faroukobayanju/fresnel-pharos/releases/tag/v1.0.0
- **Live On-Chain Proof (`cohort_141`):** [`SUBMISSION_PROOF.md`](./SUBMISSION_PROOF.md) | [`evidence/receipts.json`](./evidence/receipts.json)
- **Workspace Packages:** `@pharos-flightcheck/sdk` (`viem`-only), `@pharos-flightcheck/cli` (Node 24 built-ins), `apps/cockpit` (Next.js 15)

---

## Table of Contents

1. [The Pain and How We Found It (Explanation)](#the-pain-and-how-we-found-it)
2. [Why Fresnel Cannot Exist Without This Architecture (Explanation)](#why-fresnel-cannot-exist-without-this-architecture)
3. [Confirmed On-Chain Proof (`cohort_141`, Pharos Atlantic Testnet)](#confirmed-on-chain-proof-cohort_141-pharos-atlantic-testnet)
4. [Tutorial: First Preflight Verdict and Fee X-Ray in 3 Steps](#tutorial-first-preflight-verdict-and-fee-x-ray-in-3-steps)
5. [How-To Guides](#how-to-guides)
6. [Technical Reference](#technical-reference)
7. [Supporting Documentation and Diagrams](#supporting-documentation-and-diagrams)

---

## The Pain and How We Found It

When you build gasless experiences on Pharos Atlantic with native sponsored transactions (Type `0x53`, gas token `PROS`), sponsor admission (`willPay(PaymentContext)`, selector `0x1e0cf379`) is decoupled from inner contract execution. While building and testing directly against live Atlantic contracts (`ChallengeSponsor` `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` and `ReferenceApp` `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`), we hit four concrete engineering failures that break production relayers and drain sponsor budgets silently:

### 1. Silent Sponsor Quota Drain on App Reverts (`SPONSOR_PAID_REVERT_DRAIN`)
If `ChallengeSponsor` approves admission (`Decision.Approved`), an inner contract revert (such as `ReferenceApp.run(0)` throwing `ZeroInput()`) still lands on-chain with `status = 0x0` and deducts `gasLimit * maxFeePerGas` from the sponsor budget while the sender pays `0 wei`. We proved this live on Atlantic in block `34735072` ([`0x7007fd79...b25e`](https://atlantic.pharosscan.xyz/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e)): a single unguarded `run(0)` revert drained `1,500,000,000,000,000 wei` (`0.0015 PROS`) from Account A's `ChallengeSponsor` quota while Account A's wallet balance moved `0 wei`. Standard EVM wallets and RPC clients never correlate sponsor admission with inner target simulation before signing.

### 2. The Pharosscan Fee-Attribution Blind Spot
Open any Type `0x53` transaction on `atlantic.pharosscan.xyz` today: the Transaction Overview does not show tx type `0x53`, the sponsor address, or whether the sponsor or sender paid gas. Operators debugging drained pools and judges auditing submissions cannot verify fee attribution from the explorer UI or from shared vault balance deltas alone. Proving who paid requires decoding `ChallengeSponsor` `QuotaReserved` logs (`0x4efe7c07...`), `TargetedSponsor` Log 0 (`0xb0cea34a...`), `receipt.payer`, `0x1e0cf379` calldata, and pre/post sender wei deltas at `blockNumber - 1`.

### 3. Live Protocol Traps We Hit and Encapsulated
Testing directly against live Atlantic RPC uncovered three subtle failures that every Pharos builder otherwise trips over:
- **`willPay(ctx)` `msg.sender` guard:** Calling `ChallengeSponsor.willPay(ctx)` via plain `eth_call` (omitting `from`, which defaults `msg.sender` to `0x0000...0000`) returns `false` even for a fully funded, eligible sender (`checkPayment` = `Approved`). On Pharos Type `0x53`, the protocol invokes `willPay` with `msg.sender == ctx.sender`, so preflight simulation must pass `from: ctx.sender`.
- **`uint64` ABI parity on `PaymentContext`:** Live Atlantic tx `0x9c0a32a1...1b93` uses selector `0x1e0cf379`, which hashes `nonce` and `gasLimit` as `uint64` (not `uint256`). Using `uint256` silently computes the wrong selector and breaks every `willPay` and `checkPayment` call.
- **Canonical minimal Type `0x53` RLP encoding:** Signing native `0x53` transactions requires 11-field `senderDigest`, 9-field `0x00`-domain `payerAuthDigest`, `0n -> 0x`, and stripping leading `0x00` bytes from secp256k1 `r` and `s` scalars (`rlpSignatureScalar`). A single unstripped leading zero causes intermittent signature rejection across nonces.

### 4. Sender Rejection Fees, Identity Spoofs, and Gas-Cap Lockups
Unactivated senders (`nonce == 0 && balance == 0`), zero-quota senders (`InsufficientBudget`), `payerData` identity spoofs (Account C encoding Account A's address), nonzero `call.value` injections (`NonZeroValue`), or inflated `gasLimit > 300,000` (`GasLimitTooHigh`) either charge rejection gas to the sender (`SENDER_REJECTION_FEE`) or lock shared sponsor capacity (`GAS_LOCKUP`).

**What Fresnel solves:** Fresnel puts a zero-gas, 7-check firewall directly in front of signing (`withSponsorGuard`), ships a 256-nonce-tested canonical Type `0x53` signer (`signer0x53`), exposes wei-level fee forensics (`analyzeFeeAttribution`) over both CLI and a stateless web Cockpit, and generates secret-scanned `SUBMISSION_PROOF.md` bundles in one command.

---

## Why Fresnel Cannot Exist Without This Architecture

![Fresnel Three-Tier Zero-Custody Architecture](./diagrams/fresnel-architecture.png)

*Editable diagram triplet: [`fresnel-architecture.mmd`](./diagrams/fresnel-architecture.mmd) | [`fresnel-architecture.svg`](./diagrams/fresnel-architecture.svg) | [`fresnel-architecture.excalidraw`](./diagrams/fresnel-architecture.excalidraw) (open at excalidraw.com via File -> Open)*

A single monolithic web app or a plain shell script cannot solve Pharos sponsorship protection safely. Each of Fresnel's three tiers exists to enforce a strict runtime or security boundary:

### 1. Why `packages/sdk` (`viem`-only, zero Node APIs) Must Be Standalone
Relayers, browser dApps, Next.js serverless routes, and local CLI harnesses all need the exact same 7-check firewall (`runPreflight`, `withSponsorGuard`), canonical Type `0x53` RLP codec (`signer0x53`), rate-paced RPC client (`FlightCheckRpcClient`), and forensic reconciler (`analyzeFeeAttribution`). If the SDK imported `node:fs`, `process.env`, or CLI formatters, browser dApps and Vercel serverless deployments could not reuse it. Keeping `packages/sdk` strictly `viem`-only lets any Pharos team drop in `withSponsorGuard` in 3 lines across browser, server, or agent runtimes.

### 2. Why `packages/cli` (Node 24 Built-ins Only) Must Own Signing and Proof Generation
Private keys (`ACCOUNT_A/B/C_PRIVATE_KEY`) must never enter a browser bundle, HTTP request, or third-party host. Only the local CLI reads gitignored `.env`, signs canonical Type `0x53` transactions locally via `create0x53Signer()`, broadcasts live boundary proofs to Pharos Atlantic, enforces `assertNoEnvSecrets` across stdout/stderr/files, and writes `SUBMISSION_PROOF.md` + `evidence/receipts.json`. Zero external CLI frameworks (`commander`, `chalk`, `ethers`) keep installation lean and clean for direct inclusion in `PharosNetwork/examples`.

### 3. Why `apps/cockpit` Must Use Stateless Next.js API Routes
Judges and developers need to inspect live Atlantic sponsor pools, test all 5 attack presets (`Valid run(1)`, `App-Revert run(0)`, `Account C payerData Spoof`, `Gas-Cap Inflation`, `Nonzero Value Injection`), and run wei-level X-Ray audits in a browser without creating an `.env` file or pasting a single private key. Stateless API routes (`/api/pool`, `/api/inspect`, `/api/preflight`) share a module-level singleton `FlightCheckRpcClient` paced below the `500 req / 5 min` public Atlantic cap, enforce streaming `64 KB` payload limits (`HTTP 413`), validate strict `uint64`/`uint256` bounds, and apply CSP + security headers in `next.config.ts`.

### Pre-Broadcast Firewall and Fee-Attribution Flow

![Type 0x53 Pre-Broadcast Firewall and Fee-Attribution Flow](./diagrams/type-0x53-preflight-flow.png)

*Editable diagram triplet: [`type-0x53-preflight-flow.mmd`](./diagrams/type-0x53-preflight-flow.mmd) | [`type-0x53-preflight-flow.svg`](./diagrams/type-0x53-preflight-flow.svg) | [`type-0x53-preflight-flow.excalidraw`](./diagrams/type-0x53-preflight-flow.excalidraw)*

### Trade-Offs and Alternatives Considered
- **Off-chain preflight firewall vs. custom on-chain sponsor contract:** We chose a reusable Track 2 off-chain guard + diagnostics SDK so any existing sponsor (`ChallengeSponsor`, `TargetedSponsor`, `FaucetSponsor`, or custom Track 1 contracts) gains revert-drain and lockup protection without redeploying contracts. Trade-off: preflight protects callers who route through `withSponsorGuard`; it cannot alter the protocol rule that an unguarded included revert still consumes sponsor quota.
- **Pure `viem` + Node 24 built-ins vs. heavy SDK/CLI dependencies:** We rejected `ethers`, `commander`, and `chalk` in favor of `viem` and `node:util` `parseArgs`. Trade-off: slightly more explicit formatting code in `packages/cli/src/format.ts`, rewarded with minimal dependencies and fast `pnpm` installs.
- **Honest `receipt-logs-only` fallback vs. estimated balance deltas:** When a non-archive RPC cannot serve `eth_getBalance(..., blockNumber - 1)`, `analyzeFeeAttribution` reports `evidenceSource = 'receipt-logs-only'` with `null` deltas instead of guessing wei values. Trade-off: attribution requires an archive-capable RPC (like Atlantic public RPC) or live pre/post snapshots for full wei reconciliation.

---

## Confirmed On-Chain Proof (`cohort_141`, Pharos Atlantic Testnet)

Generated live by `node packages/cli/dist/index.js verify --broadcast --out SUBMISSION_PROOF.md` against `ChallengeSponsor` (`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`) and `ReferenceApp` (`0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`).

- **Assigned Account B Public Address:** `0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179`
- **Full Audit Report:** [`SUBMISSION_PROOF.md`](./SUBMISSION_PROOF.md)
- **Machine-Readable Receipts:** [`evidence/receipts.json`](./evidence/receipts.json)

| Role / Boundary | Wallet / Input | Result | Confirmed On-Chain Evidence and Quota Accounting |
| --- | --- | --- | --- |
| **Account B Clean Control** | `0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179` (`ReferenceApp.run(1)`, 85k gas) | **PASS** (`SPONSOR_PAID_SUCCESS`) | [`0xf2755346...826e`](https://atlantic.pharosscan.xyz/tx/0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e): Block `34735061`, `type 0x53`, `status = success`, `34,266 gas` (`34,266,000,000,000 wei`), sender delta `0 wei`, `QuotaReserved = 850,000,000,000,000 wei`. Account B `remainingBudgetWei`: `10000000000000000 -> 9150000000000000 wei`, then **unchanged** (`untouched=true`) across all boundary tests. |
| **Boundary A1 (Identity Isolation)** | Account C `0x5130...5136` encoding Account A `0xC98B...ABE4` in `payerData` | **PASS** (`BLOCK` at 0 gas) | Blocked locally by `payer-data-identity` + `ChallengeSponsor.checkPayment = InsufficientBudget`. `0 wei` gas spent; Account A and B quotas untouched. |
| **Boundary A2 (Value Isolation)** | Account A `0xC98B...ABE4` injecting `call.value = 1000000000000000 wei` | **PASS** (`BLOCK` at 0 gas) | Blocked locally by `value-isolation` + `ChallengeSponsor.checkPayment = NonZeroValue`. `0 wei` gas spent; Account A and B quotas untouched. |
| **Boundary B1 (App-Revert Drain)** | Account A `0xC98B...ABE4` calling `ReferenceApp.run(0)` (`ZeroInput()`) | **PASS** (Guard-ON `BLOCK` vs Guard-OFF `SPONSOR_PAID_REVERT_DRAIN`) | Fresnel Guard-ON blocked locally at `0 gas` (`willPay` approved, target reverted). Controlled Guard-OFF broadcast [`0x7007fd79...b25e`](https://atlantic.pharosscan.xyz/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e) (Block `34735072`, `status = reverted`, `34,233 gas`) emitted `QuotaReserved = 1,500,000,000,000,000 wei`, draining Account A (`0.02 -> 0.0185 PROS`) while sender delta stayed `0 wei` and Account B stayed untouched. |
| **Boundary B2 (Zero-Quota Guard)** | Account C `0x5130...5136` (`0 PROS` quota) calling `ReferenceApp.run(1)` | **PASS** (`BLOCK` at 0 gas) | Blocked locally by `ChallengeSponsor.checkPayment = InsufficientBudget` to prevent sender rejection fees; Account B quota untouched. |

### Judge Review Checklist

| Challenge Criterion | How Fresnel Satisfies It | Verification Path |
| --- | --- | --- |
| **Practical engineering value** | Drop-in 3-line `withSponsorGuard` SDK, canonical `signer0x53`, zero-bloat CLI, and live Cockpit solving the `Pharosscan` blind spot and silent app-revert drains. | [`packages/sdk/src/guard.ts`](./packages/sdk/src/guard.ts), https://fresnel-pharos.vercel.app |
| **Boundary verification** | Account B control tx + 4 boundaries (A1, A2, B1 live on-chain revert drain comparison, B2) with `QuotaReserved` + `remainingBudgetWei` before/after reconciliation. | [`SUBMISSION_PROOF.md`](./SUBMISSION_PROOF.md), [`evidence/receipts.json`](./evidence/receipts.json) |
| **Independent reproducibility** | Fresh A/B/C accounts reproduce the entire suite with one command (`pnpm cli verify --broadcast --out SUBMISSION_PROOF.md`); read-only tests need zero keys. | `pnpm test` (`106/106` pass), `pnpm cli verify --dry-run` |
| **Zero secrets** | `.env` gitignored and `.vercelignore`d; `assertNoSecrets` and `assertNoEnvSecrets` scan all CLI/UI/proof outputs. | `packages/sdk/test/report.test.ts`, `packages/cli/test/cli.test.ts` |

---

## Tutorial: First Preflight Verdict and Fee X-Ray in 3 Steps

You will install Fresnel, inspect a live Pharos Atlantic Type `0x53` transaction with full wei-level attribution, and watch the preflight firewall block a sponsor-draining `ReferenceApp.run(0)` call at zero gas. **No `.env` file or private keys are needed.**

### What You Need
- Node.js `>= 22` (verified on `v24.11.1`)
- `pnpm` (`>= 9`)

### Step 1: Install and Build the Workspace

```bash
pnpm install
pnpm build
```

This compiles `@pharos-flightcheck/sdk` (`packages/sdk/dist/`), `@pharos-flightcheck/cli` (`packages/cli/dist/`), and `apps/cockpit` (`.next/`).

### Step 2: Inspect Live Account B Control Attribution on Pharos Atlantic

```bash
pnpm cli inspect 0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e
```

You see live Atlantic telemetry decoded directly from RPC: `Tx Type: 0x53`, `Status: success`, `Fee Payer Class: SPONSOR_PAID_SUCCESS`, `Gas Used: 34266`, `Sender Delta: 0 wei`, and `ChallengeSponsor QuotaReserved (reservedWei=850000000000000, remainingWei=9150000000000000)`.

### Step 3: Block a Sponsor-Draining `ReferenceApp.run(0)` Call Before Broadcast

```bash
pnpm cli preflight \
  --sender 0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179 \
  --sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B \
  --target 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000000 \
  --gas 150000
```

Fresnel returns exit code `2` with `Verdict: BLOCK`, `Quota Risk: SPONSOR_REVERT_DRAIN`, noting that `ChallengeSponsor.willPay` approved admission while `ReferenceApp.run(0)` reverted `ZeroInput()`. Zero gas spent, zero quota drained.

### What You Built and Verified
You verified live `ChallengeSponsor` fee attribution and pre-broadcast revert protection against Pharos Atlantic. Next, launch the local Cockpit (`pnpm dev` -> `http://localhost:3000/cockpit`) or follow the How-To Guides below to integrate the SDK or run live proofs with your own A/B/C pack.

---

## How-To Guides

### How to Wrap a Pharos Client with `withSponsorGuard`

Intercept unsafe Type `0x53` calls in 3 lines before signing or broadcasting.

#### Prerequisites
- `@pharos-flightcheck/sdk` built or installed in a TypeScript/JavaScript project (`viem` peer/runtime included).

#### Steps

1. Instantiate `FlightCheckRpcClient` and wrap your broadcast client with `withSponsorGuard`:

   ```ts
   import {
     FlightCheckRpcClient,
     PHAROS_ATLANTIC,
     SponsorGuardBlockedError,
     withSponsorGuard,
   } from '@pharos-flightcheck/sdk';

   const rpc = new FlightCheckRpcClient({
     rpcUrl: process.env.PHAROS_RPC_URL ?? PHAROS_ATLANTIC.rpcUrl,
   });

   const guarded = withSponsorGuard(pharosClient, {
     rpc,
     sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
     policy: { maxGasLimit: PHAROS_ATLANTIC.challengeMaxGasLimitPerTx },
   });
   ```

2. Send a sponsored `PaymentContext` through `guarded.sendSponsoredTransaction(ctx)`:

   ```ts
   try {
     await guarded.sendSponsoredTransaction(paymentContext);
   } catch (err) {
     if (err instanceof SponsorGuardBlockedError) {
       console.error(err.verdict.estimatedQuotaRisk, err.verdict.summary);
     }
   }
   ```

3. For controlled Guard-OFF comparison tests, pass `mode: 'bypass'` and `onVerdict` so preflight still records the verdict while forwarding the call.

#### Verification
Run `pnpm --filter @pharos-flightcheck/sdk test` (`packages/sdk/test/guard.test.ts` proves blocked calls never invoke the inner `sendSponsoredTransaction`).

#### Troubleshooting
- **`willPay(ctx) returned false` for a funded account:** Confirm `ctx.nonce`, `ctx.gasLimit <= 300000`, `ctx.calls[0].value === 0n`, and `ctx.calls[0].to === ReferenceApp`. Fresnel automatically passes `from: ctx.sender` on `eth_call`.
- **HTTP 429 from public RPC:** Set `PHAROS_RPC_URL` to a dedicated ZAN or Alchemy Atlantic endpoint. Public RPC caps traffic at `500 req / 5 min`.

---

### How to Reproduce Live Step 2 Proofs with Your Own A/B/C Wallets

Generate a fresh `SUBMISSION_PROOF.md` and `evidence/receipts.json` using your own assigned Pharos A/B/C accounts.

#### Prerequisites
- Completed `pnpm install && pnpm build`.
- Assigned Pharos Atlantic A/B/C private keys (Account A with experiments quota, Account B with clean control quota, Account C with `0 PROS` quota).

#### Steps

1. Copy `.env.example` to `.env` (gitignored, mode `0600`) and populate `ACCOUNT_A_PRIVATE_KEY`, `ACCOUNT_B_PRIVATE_KEY`, and `ACCOUNT_C_PRIVATE_KEY`:

   ```bash
   cp .env.example .env
   chmod 600 .env
   ```

2. Run a read-only sanity check first (0 gas spent):

   ```bash
   pnpm cli verify --dry-run --json
   ```

   Confirm `"passedCount": 4` and your expected `accountBAddress`.

3. Execute the live Step 2 proof run against `ChallengeSponsor`:

   ```bash
   pnpm cli verify --broadcast --out SUBMISSION_PROOF.md
   ```

   Account B broadcasts only the single clean `ReferenceApp.run(1)` control tx (`85,000` gas limit = `0.00085 PROS` reserved). Account A runs the controlled `run(0)` app-revert comparison (`150,000` gas limit = `0.0015 PROS` reserved). Bonus C runs only when `BONUS_C_ACCOUNT_1_PRIVATE_KEY` and `BONUS_C_ACCOUNT_2_PRIVATE_KEY` are also set in `.env`.

#### Verification
Confirm exit code `0`, inspect `SUBMISSION_PROOF.md`, verify `untouched=true` on Account B's `remainingBudgetWei` row, and check `git status` to ensure `.env` is never tracked.

#### Troubleshooting
- **Exit code `1` mentioning missing key:** Verify `.env` sits in the repository root and contains 32-byte hex keys (`0x` + 64 hex chars).
- **Exit code `2`:** One or more required boundary assertions failed; inspect stderr and the generated verdicts before submitting.

---

### How to Sign and Decode a Native Type `0x53` Sponsored Transaction

Encode and verify canonical minimal Type `0x53` RLP envelopes directly in TypeScript.

#### Prerequisites
- `@pharos-flightcheck/sdk` built (`pnpm --filter @pharos-flightcheck/sdk build`).

#### Steps

1. Sign a `PaymentContext` with `create0x53Signer()` and decode it back to verify sender recovery:

   ```ts
   import {
     PHAROS_ATLANTIC,
     create0x53Signer,
     decodeSponsoredTransaction,
     encodeReferenceAppRun,
   } from '@pharos-flightcheck/sdk';

   const signer = create0x53Signer();
   const raw0x53 = await signer.signSponsoredTx({
     ctx: {
       chainId: BigInt(PHAROS_ATLANTIC.chainId),
       sender: accountBAddress,
       nonce: 1n,
       gasLimit: 85_000n,
       maxFeePerGas: 10_000_000_000n,
       maxPriorityFeePerGas: 0n,
       calls: [
         {
           to: PHAROS_ATLANTIC.contracts.referenceApp,
           value: 0n,
           data: encodeReferenceAppRun(1n),
         },
       ],
       payerData: '0x',
     },
     sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
     privateKey: process.env.ACCOUNT_B_PRIVATE_KEY as `0x${string}`,
   });

   const decoded = await decodeSponsoredTransaction(raw0x53);
   ```

#### Verification
Run `pnpm --filter @pharos-flightcheck/sdk test` (`test/signer0x53.test.ts` round-trips 256 consecutive nonces with zero leading-zero scalar bugs and exact EOA sender recovery).

#### Troubleshooting
- **Non-canonical RLP error on RPC broadcast:** Always encode via `signSponsoredTransaction` or `create0x53Signer()` rather than custom RLP serializers; `rlpSignatureScalar` strips leading `0x00` bytes on `r` and `s` automatically.

---

## Technical Reference

### Verified Pharos Atlantic Testnet Constants (`688689`, `v0.19.0` / `v0.20.0`)

| Component | Verified Value / Address |
| --- | --- |
| Network / Chain ID | `Pharos Atlantic Testnet` (`688689` / `0xa8231`) |
| Native Sponsored Tx Type / Gas Token | `0x53` / `PROS` |
| Public RPC (override: `PHAROS_RPC_URL`) | `https://atlantic.dplabs-internal.com` (`500 req / 5 min`, 64 pending/addr) |
| Block Explorer | `https://atlantic.pharosscan.xyz` |
| `ChallengeSponsor` (Step 2 Primary) | [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B) (`maxGasLimitPerTx = 300,000`, `20 gwei` cap) |
| `ReferenceApp` (Step 2 Target) | [`0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`](https://atlantic.pharosscan.xyz/address/0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983) (`run(uint256)` = `0xa444f5e9`, `ZeroInput()` on `0`) |
| `SponsorRegistry` (`SponsorVault`) | [`0x6971878d08a820dcd2ac83a879752788ade4f6c5`](https://atlantic.pharosscan.xyz/address/0x6971878d08a820dcd2ac83a879752788ade4f6c5) (`withdrawDelayBlocks = 256`) |
| `TargetedSponsor` | [`0x78e4F60a08118F57b63f063bAC296cC38a4adA66`](https://atlantic.pharosscan.xyz/address/0x78e4F60a08118F57b63f063bAC296cC38a4adA66) |
| `FaucetSponsor` | [`0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`](https://atlantic.pharosscan.xyz/address/0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356) |
| Legacy Reference App | [`0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64`](https://atlantic.pharosscan.xyz/address/0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64) (`mint(uint256)` = `0xa0712d68`) |
| `willPay(PaymentContext)` Selector | `0x1e0cf379` (`uint64` `nonce` and `gasLimit`, verified vs `0x9c0a32a1...1b93`) |
| `remainingBudgetWei(address)` Selector | `0x41c354d9` |
| `ChallengeSponsor` `QuotaReserved` Topic0 | `0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599` |
| `TargetedSponsor` Log 0 Topic0 | `0xb0cea34ae7776e233b4853d167b84e1b3c2cf280c406f3686b704fe85a9cf47b` |

### CLI Command Reference (`pnpm cli <command>`)

| Command | Required / Optional Flags | Exit Codes |
| --- | --- | --- |
| `monitor` | `[--rpc <url>] [--json]` | `0` ok, `1` RPC/usage error |
| `inspect <txHash>` | `<txHash>` (66-char `0x` hex), `[--rpc <url>] [--json]` | `0` ok, `1` invalid hash / RPC error |
| `preflight` | `--sender <addr> --target <addr> --data <hex>` `[--sponsor <addr>] [--gas <uint64>] [--max-fee <wei>] [--value <wei>] [--payer-data <hex>] [--nonce <uint64>] [--rpc <url>] [--json]` | `0` `ALLOW`/`WARN`, `1` usage/RPC error, `2` `BLOCK` |
| `verify` | `[--dry-run \| --broadcast] [--out <file>] [--rpc <url>] [--json]` | `0` all boundaries passed, `1` missing key / secret leak / RPC error, `2` boundary failure |

### SDK Public Surface (`@pharos-flightcheck/sdk`)

| Module | Key Exports | Responsibility |
| --- | --- | --- |
| `abi.ts` | `WILL_PAY_ABI`, `CHALLENGE_SPONSOR_ABI`, `SPONSOR_REGISTRY_ABI`, `REFERENCE_APP_ABI`, `encodeWillPayCall`, `decodeWillPayCall`, `encodeCheckPaymentCall`, `decodeChallengeDecision`, `encodeRemainingBudgetCall`, `decodeRemainingBudgetResult`, `encodeReferenceAppRun`, `decodeQuotaReservedLog`, `decodeTargetedSponsorLog` | Exact `0x1e0cf379` 8-field `PaymentContext` codec and event/decision decoders |
| `rpc.ts` | `FlightCheckRpcClient`, `RpcResponseError` | Sliding-window rate pacer (`450 req / 5 min` default), timeout, exponential backoff, `SponsorRegistry` telemetry |
| `preflight.ts` | `runPreflight` | 7 deterministic checks (`chain-id`, `sender-activation`, `value-isolation`, `target-selector-allowlist`, `payer-data-identity`, `gas-sizing`, `willpay-and-target-sim`) |
| `guard.ts` | `withSponsorGuard`, `SponsorGuardBlockedError` | Zero-gas Proxy wrapper (`enforce` / `bypass` modes) |
| `forensics.ts` | `analyzeFeeAttribution` | Wei-level sender vs. sponsor attribution (`archive-state`, `live-snapshot`, `receipt-logs-only`) |
| `signer0x53.ts` | `create0x53Signer`, `signSponsoredTransaction`, `decodeSponsoredTransaction`, `encodeUnsignedSponsoredTx`, `computeSenderDigest`, `computePayerAuthDigest`, `rlpSignatureScalar`, `deriveAddressFromPrivateKey` | Canonical minimal Type `0x53` RLP signer and verifier |
| `concurrency.ts` | `executeConcurrencyRace`, `reconstructRaceOrder` | Bonus C concurrent 1-slot race ordering by `(blockNumber, transactionIndex)` enforcing `approvedCount <= 1` |
| `report.ts` | `generateSubmissionProofMarkdown`, `serializeProofBundleJson`, `assertNoSecrets` | 7-section `SUBMISSION_PROOF.md` generator and secret scanner |

### Stateless Cockpit HTTP API (`apps/cockpit`)

| Endpoint | Method | Parameters / Constraints | Response |
| --- | --- | --- | --- |
| `/api/pool` | `GET` | None | `SponsorPoolSnapshot` JSON (`bigint` serialized as decimal strings) |
| `/api/inspect` | `GET` | `?txHash=0x<64 hex>` (strict validation, `400` on invalid) | `FeeAttributionReport` JSON |
| `/api/preflight` | `POST` | JSON `{ sponsor, ctx, policy? }`, streaming `64 KB` max body (`413` over limit), strict `uint64`/`uint256` bounds (`400` on overflow) | `GuardVerdict` JSON |

### Test Suite Verification

Run all 106 unit and integration tests across the workspace with zero `.env` or network access required:

```bash
pnpm test
```

- `packages/sdk`: **67 / 67** Vitest tests pass (`8` files, including 256-nonce Type `0x53` RLP round-trip)
- `packages/cli`: **18 / 18** Vitest tests pass (`1` file, including `.env` secret-leak refusal and exit-code enforcement)
- `apps/cockpit`: **21 / 21** Vitest tests pass (`2` files, including streaming `413` cap, prototype-pollution protection, and CSP headers)

---

## Supporting Documentation and Diagrams

- **Live On-Chain Proof Report:** [`SUBMISSION_PROOF.md`](./SUBMISSION_PROOF.md)
- **Machine-Readable Receipt Bundle:** [`evidence/receipts.json`](./evidence/receipts.json)
- **Architecture Diagram Triplet:** [`diagrams/fresnel-architecture.png`](./diagrams/fresnel-architecture.png) | [`diagrams/fresnel-architecture.svg`](./diagrams/fresnel-architecture.svg) | [`diagrams/fresnel-architecture.excalidraw`](./diagrams/fresnel-architecture.excalidraw) | [`diagrams/fresnel-architecture.mmd`](./diagrams/fresnel-architecture.mmd)
- **Preflight & X-Ray Flow Triplet:** [`diagrams/type-0x53-preflight-flow.png`](./diagrams/type-0x53-preflight-flow.png) | [`diagrams/type-0x53-preflight-flow.svg`](./diagrams/type-0x53-preflight-flow.svg) | [`diagrams/type-0x53-preflight-flow.excalidraw`](./diagrams/type-0x53-preflight-flow.excalidraw) | [`diagrams/type-0x53-preflight-flow.mmd`](./diagrams/type-0x53-preflight-flow.mmd)
- **Design Specification:** [`docs/superpowers/specs/2026-12-14-pharos-flightcheck-design.md`](./docs/superpowers/specs/2026-12-14-pharos-flightcheck-design.md)
- **Brand & Visual System Guidelines:** [`docs/brand-guidelines.md`](./docs/brand-guidelines.md)
