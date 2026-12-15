# Fresnel

**Pharos Type `0x53` Preflight Firewall, Native RLP Signer & Wei-Level Fee-Attribution Forensics for Pharos Atlantic Testnet (`688689` / `v0.19.0`, Starter Kit `v0.20.0`).**

Built on `@pharos-flightcheck/sdk`, `@pharos-flightcheck/cli`, and the `apps/cockpit` web application for **Track 2 (Preflight Guard, Diagnostics, or Pool Monitor)** of the *Build Gasless on Pharos* challenge.

- **Live Cockpit (Vercel):** https://fresnel-pharos.vercel.app (Mission Control: https://fresnel-pharos.vercel.app/cockpit · SDK Spec: https://fresnel-pharos.vercel.app/sdk)
- **59s 1080p30 Demo Video:** https://github.com/faroukobayanju/fresnel-pharos/releases/tag/v1.0.0
- **Live On-Chain Proof (`cohort_141`):** [`SUBMISSION_PROOF.md`](./SUBMISSION_PROOF.md) · [`evidence/receipts.json`](./evidence/receipts.json)

---

## Confirmed On-Chain Evidence (`cohort_141`, Pharos Atlantic Testnet)

Full reproducible audit report: [`SUBMISSION_PROOF.md`](./SUBMISSION_PROOF.md) · Machine-readable receipts: [`evidence/receipts.json`](./evidence/receipts.json)

| Role / Boundary | Wallet / Contract | Result | On-Chain Proof / Attribution |
| --- | --- | --- | --- |
| **Account B Clean Control** | `0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179` | **PASS** (`SPONSOR_PAID_SUCCESS`) | [`0xf2755346...826e`](https://atlantic.pharosscan.xyz/tx/0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e) — Block `34735061`, `type 0x53`, `ReferenceApp.run(1)`, `34,266 gas` (`34,266,000,000,000 wei`), sender delta `0 wei`, `QuotaReserved` `850,000,000,000,000 wei`. Account B `remainingBudgetWei` stayed `9,150,000,000,000,000 wei` untouched through all boundary tests. |
| **Boundary A1 (Identity Isolation)** | Account C `0x5130...5136` claiming Account A `0xC98B...ABE4` | **PASS** (`BLOCK` @ 0 gas) | Blocked locally (`payer-data-identity` + `ChallengeSponsor.checkPayment = InsufficientBudget`) prior to broadcast; Account A & B quotas untouched. |
| **Boundary A2 (Value Isolation)** | Account A `0xC98B...ABE4` (`call.value = 1e15 wei`) | **PASS** (`BLOCK` @ 0 gas) | Blocked locally (`value-isolation` + `ChallengeSponsor.checkPayment = NonZeroValue`) prior to broadcast; Account A & B quotas untouched. |
| **Boundary B1 (App-Revert Drain)** | Account A `0xC98B...ABE4` (`ReferenceApp.run(0)`) | **PASS** (`BLOCK` vs Guard-OFF `SPONSOR_PAID_REVERT_DRAIN`) | Fresnel preflight blocked locally at `0 gas` (`willPay` approved, target `ZeroInput()` reverted). Controlled Guard-OFF broadcast [`0x7007fd79...b25e`](https://atlantic.pharosscan.xyz/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e) (Block `34735072`, `status = reverted`) proved `34,233 gas` + `QuotaReserved` `1,500,000,000,000,000 wei` drained Account A (`0.02 -> 0.0185 PROS`) while sender delta was `0 wei` and Account B stayed untouched. |
| **Boundary B2 (Zero-Quota Guard)** | Account C `0x5130...5136` (`0 PROS` quota) | **PASS** (`BLOCK` @ 0 gas) | Blocked locally (`ChallengeSponsor.checkPayment = InsufficientBudget`) prior to broadcast to prevent sender rejection fees; Account B quota untouched. |

---

## Why Fresnel Exists (and the Pharosscan Blind Spot)

Pharos Atlantic v0.19.0 native sponsored transactions (Type `0x53`, gas token `PROS`) decouple sponsor admission (`willPay(PaymentContext)`, selector `0x1e0cf379`, plus `ChallengeSponsor.checkPayment(PaymentContext)`) from inner target execution:

1. **Silent Sponsor Quota Drain on App Reverts:** If sponsor admission approves (`Decision.Approved`), an inner application call that reverts (such as `ReferenceApp.run(0)` reverting `ZeroInput()`) still lands on-chain as `reverted` and charges `gasUsed * effectiveGasPrice` in `PROS` to the sponsor pool (`SPONSOR_PAID_REVERT_DRAIN`).
2. **Sender Rejection & Gas-Cap Lockup:** Unactivated senders (`nonce == 0 && balance == 0`) or declined contexts (`WrongSelector`, `NonZeroValue`, `GasLimitTooHigh`, `InsufficientBudget`) incur sender-side failures/fees (`SENDER_REJECTION_FEE`), while inflated `gasLimit` bounds above `ChallengeSponsor.maxGasLimitPerTx` (`300,000`) lock sponsor pool capacity (`GAS_LOCKUP`).
3. **Pharosscan Visibility Blind Spot:** `atlantic.pharosscan.xyz` Transaction Overview currently does not surface Type `0x53` sponsorship attribution or identify which sponsor paid gas. Proving fee attribution requires correlating RPC `receipt.payer`, `ChallengeSponsor` `QuotaReserved` events, `TargetedSponsor` settlement logs (`Log 0`), decoded `willPay(PaymentContext)` calldata, and pre/post wei balance deltas.

**Fresnel** eliminates blind spots before and after broadcast:
- **Zero-gas pre-broadcast firewall (`withSponsorGuard`)** blocks unsafe `0x53` transactions locally before signing or RPC broadcast, surfacing exact `ChallengeSponsor.Decision` + `remainingWei` diagnostics.
- **Native Type `0x53` RLP Signer (`READY` — 256-nonce tested)** implements canonical minimal RLP (`0n -> 0x`, leading-zero scalar stripping via `rlpSignatureScalar`), 11-field `senderDigest`, 9-field `0x00`-domain `payerAuthDigest`, `signSponsoredTransaction`, and `decodeSponsoredTransaction` in pure `viem`.
- **Wei-level forensic X-Ray (`analyzeFeeAttribution`)** decodes `ChallengeSponsor` `QuotaReserved` events, `TargetedSponsor` Log 0, `receipt.payer`, and `0x1e0cf379` `PaymentContext`, reconciling exact sender vs. sponsor `PROS` wei deltas (falling back honestly to `receipt-logs-only` when non-archive RPC lacks `blockNumber - 1` state).
- **One-command proof generator (`verify`)** executes Boundary A, Boundary B, Bonus C (concurrent 1-slot race), and Account B Control (`ReferenceApp.run(1)`), emitting `SUBMISSION_PROOF.md` and `evidence/receipts.json`.

---

## Architecture

```text
+-------------------------------------------------------------------+
|                     apps/cockpit (Next.js 15)                     |
|  Editorial Overview (/) · Mission Control (/cockpit) · /sdk       |
|  - Preflight Simulator (Guard ON vs OFF, ChallengeSponsor presets)|
|  - Fee-Attribution X-Ray (QuotaReserved + Log 0 + live RPC)       |
|  - Concurrency Race Lab (Bonus C (block, txIndex) slot timeline)  |
|  - Proof Bundle & SUBMISSION_PROOF.md Exporter                    |
|  Stateless API routes: /api/pool, /api/inspect, /api/preflight    |
+-------------------------------+-----------------------------------+
                                | imports
+-------------------------------v-----------------------------------+
|                     packages/cli (Node >=22)                      |
|  pharos-flightcheck monitor | inspect | preflight | verify        |
|  Outputs: ANSI telemetry, --json, SUBMISSION_PROOF.md, receipts   |
+-------------------------------+-----------------------------------+
                                | imports
+-------------------------------v-----------------------------------+
|                     packages/sdk (viem-only)                      |
|  - abi.ts         willPay, ChallengeSponsor, SponsorRegistry, App |
|  - rpc.ts         Rate-paced Atlantic RPC + SponsorRegistry reads |
|  - preflight.ts   7 deterministic checks + checkPayment Decision  |
|  - guard.ts       3-line withSponsorGuard(client, options) proxy  |
|  - forensics.ts   QuotaReserved + Log 0 + receipt.payer wei deltas|
|  - concurrency.ts Dual-tx race + (block, txIndex) order invariant |
|  - signer0x53.ts  Native Type 0x53 RLP signer/decoder (READY)     |
|  - report.ts      SUBMISSION_PROOF.md generator + assertNoSecrets |
+-------------------------------+-----------------------------------+
                                | JSON-RPC (HTTPS)
                                v
          Pharos Atlantic Testnet (Chain ID 688689 / 0xa8231)
   ChallengeSponsor | SponsorRegistry | ReferenceApp | TargetedSponsor
```

---

## Verified Atlantic Testnet Constants (`688689`, `v0.19.0` / `v0.20.0`)

| Component | Address / Value |
| --- | --- |
| Network / Chain ID | `Pharos Atlantic Testnet` — `688689` (`0xa8231`) |
| Native Sponsored Tx Type | `0x53` (Gas token: `PROS`) |
| Public RPC | `https://atlantic.dplabs-internal.com` (500 req / 5 min; override via `PHAROS_RPC_URL`) |
| Block Explorer | `https://atlantic.pharosscan.xyz` |
| `ChallengeSponsor` (Step 2 Primary) | `0xfa219F1493D5ee63cEbC266327E40F0A299D431B` (`maxGasLimitPerTx = 300,000`, `~410 PROS` vault lock) |
| `ReferenceApp` (Step 2 Target) | `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983` (`run(uint256)` = `0xa444f5e9`, `ZeroInput()` on `0`, `ping()`) |
| `SponsorRegistry` (`SponsorVault`) | `0x6971878d08a820dcd2ac83a879752788ade4f6c5` |
| `TargetedSponsor` | `0x78e4F60a08118F57b63f063bAC296cC38a4adA66` |
| `FaucetSponsor` | `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` |
| Legacy Reference App | `0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64` (`mint(uint256)` = `0xa0712d68`) |
| `willPay(PaymentContext)` Selector | `0x1e0cf379` (verified against Atlantic tx `0x9c0a32a1...1b93`) |
| `ChallengeSponsor` `QuotaReserved` Topic0 | `0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599` |
| `TargetedSponsor` Log 0 Topic0 | `0xb0cea34ae7776e233b4853d167b84e1b3c2cf280c406f3686b704fe85a9cf47b` |
| Native Type `0x53` RLP Signer | **READY** (canonical minimal RLP + `rlpSignatureScalar`, 256-nonce tested) |

---

## Quickstart

Requires **Node.js >= 22** and **pnpm**. No `.env` file or private keys are needed to run tests, start the Cockpit, or inspect live Atlantic transactions.

```bash
pnpm install
pnpm build
pnpm test
pnpm dev
```

Open `http://localhost:3000` to launch **Fresnel** (editorial overview at `/`, live Mission Control workbench at `/cockpit`, and developer quickstart at `/sdk`) against live Pharos Atlantic RPC.

---

## 3-Line SDK Usage (`withSponsorGuard`)

Wrap any Pharos sponsored client with `withSponsorGuard` to enforce all 7 pre-broadcast checks locally at **0 gas**:

```ts
import { FlightCheckRpcClient, PHAROS_ATLANTIC, withSponsorGuard } from '@pharos-flightcheck/sdk';

const guarded = withSponsorGuard(pharosClient, {
  rpc: new FlightCheckRpcClient({ rpcUrl: process.env.PHAROS_RPC_URL }),
  sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
  policy: { maxGasLimit: PHAROS_ATLANTIC.challengeMaxGasLimitPerTx },
});
await guarded.sendSponsoredTransaction(paymentContext);
```

### The 7 Deterministic Preflight Checks

1. `chain-id` — Verifies `ctx.chainId === 688689n`.
2. `sender-activation` — Queries `eth_getTransactionCount` + `eth_getBalance` to prevent unactivated sender rejection fees.
3. `value-isolation` — Blocks non-zero `call.value` unless explicitly permitted by `policy.allowNonZeroValue`.
4. `target-selector-allowlist` — Enforces `policy.allowedTargets` and 4-byte `policy.allowedSelectors`.
5. `payer-data-identity` — Scans ABI words in `ctx.payerData` for embedded addresses differing from `ctx.sender` (Boundary A1 spoof protection).
6. `gas-sizing` — Compares `ctx.gasLimit` against `policy.maxGasLimit` (`300,000` for `ChallengeSponsor`, `500,000` generic default) and caps `eth_estimateGas` (`<= 3x` inflation cap) to prevent `GAS_LOCKUP`.
7. `willpay-and-target-sim` — Executes parallel `eth_call` against `sponsor.willPay(ctx)` (`0x1e0cf379`), `ChallengeSponsor.checkPayment(ctx)` (surfacing exact `Decision` label + `remainingWei`), and every inner call `ctx.calls[i]` to stop `SPONSOR_REVERT_DRAIN` before signing.

For controlled comparison demos, pass `mode: 'bypass'` to emit telemetry via `onVerdict` without blocking broadcast.

---

## 1-Command CLI Usage

All CLI subcommands support `--json` and `--rpc <url>` (or `PHAROS_RPC_URL`):

```bash
# 1. Live Atlantic ChallengeSponsor vault lock (410 PROS), SponsorRegistry & block telemetry
pnpm cli monitor

# 2. Wei-level Fee-Attribution X-Ray on any Atlantic tx hash
pnpm cli inspect 0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b

# 3. Pre-broadcast 0x53 preflight check against ChallengeSponsor + ReferenceApp (exits 0 on ALLOW/WARN, 2 on BLOCK)
pnpm cli preflight \
  --sender 0x18cc29f64a14fa0f04fe29c626259eb57317b6c7 \
  --sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B \
  --target 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001

# 4. Read-only verification + SUBMISSION_PROOF.md dry-run export
pnpm cli verify --dry-run --out SUBMISSION_PROOF.md
```

---

## Reproducing Boundary A, Boundary B, Bonus C & Account B Control

### Instant Verification (No Keys Required)

1. **Cockpit Live Presets:** Open `http://localhost:3000/cockpit` and run all 5 presets in **Preflight Simulator** targeting `ChallengeSponsor` (`0xfa219F...431B`) and `ReferenceApp` (`0x8C8bd9...0983`):
   - **Account B Control (`Valid run(1)`):** Passes all 7 checks (`ALLOW`, `NONE`, `gasLimit: 150,000 <= 300,000`).
   - **Boundary B1 (`App-Revert run(0)`):** Blocked by `willpay-and-target-sim` (`ZeroInput()` revert -> `SPONSOR_REVERT_DRAIN`); toggle **Guard OFF (Bypass)** to inspect on-chain sponsor drain mechanics.
   - **Boundary A1 (`Account C payerData Spoof`):** Blocked by `payer-data-identity` when `ctx.payerData` embeds `0xc0de...c0de` (`BLOCK`).
   - **Boundary A2 (`Gas-Cap Inflation (450k > 300k)`):** Blocked by `gas-sizing` (`GAS_LOCKUP`) when `gasLimit = 450,000 > ChallengeSponsor.maxGasLimitPerTx (300,000)`.
   - **Boundary A3 (`Nonzero Value Injection`):** Blocked by `value-isolation` when `calls[0].value = 1 wei` (`BLOCK`).
2. **Live Atlantic X-Ray:** In **Fee-Attribution X-Ray**, click the verified Atlantic chips (`0x4e17d5bf...359b`, `0x9c0a32a1...1b93`, `0xc3a6b4da...8f28`) or paste any `ChallengeSponsor` transaction hash to decode `QuotaReserved`, `receipt.payer`, Log 0, and `PROS` wei deltas live.
3. **Bonus C Invariant Lab:** In **Concurrency Race Lab**, switch across same-block, mined-plus-rejected, dual-rejection, and fault-injection cases backed directly by `reconstructRaceOrder` (`approvedCount <= 1` sorted by `(blockNumber, transactionIndex)`).

### Full On-Chain Live Fire Execution (Native `0x53` RLP Signer READY)

`packages/sdk/src/signer0x53.ts` implements the complete canonical Pharos Type `0x53` RLP envelope signer (`create0x53Signer()`, `signSponsoredTransaction()`, `decodeSponsoredTransaction()`, `senderDigest()`, `payerAuthDigest()`, and `rlpSignatureScalar()`), tested across 256 consecutive nonces with zero leading-zero scalar bugs:

1. Copy `.env.example` to `.env` (gitignored) and populate `PHAROS_RPC_URL`, `ACCOUNT_A_PRIVATE_KEY`, `ACCOUNT_B_PRIVATE_KEY`, `ACCOUNT_C_PRIVATE_KEY`, and optional `BONUS_C_ACCOUNT_1_PRIVATE_KEY` / `BONUS_C_ACCOUNT_2_PRIVATE_KEY` (override `PHAROS_SPONSOR` / `PHAROS_TARGET_APP` if testing custom deployments).
2. Execute the full verification suite:
   ```bash
   pnpm cli verify --broadcast --out SUBMISSION_PROOF.md
   ```
   This captures initial snapshots (`ChallengeSponsor` locked `PROS` vault + accounts), signs and broadcasts native `0x53` envelopes via `eth_sendRawTransaction` for Account B Control (`run(1)`), Boundary B1 (`run(0)`), and Bonus C concurrent race, verifies Boundary A1/A2/B2 locally, writes `SUBMISSION_PROOF.md` and `evidence/receipts.json`, and allows importing `evidence/receipts.json` directly into the Cockpit.

---

## `PharosNetwork/examples` Integration Notes

- `packages/sdk` depends solely on `viem` with zero Node-only runtime APIs, making it portable across browser UIs, Node CLI scripts, and serverless routes.
- `packages/cli` uses Node `>=22` built-ins (`node:util`, `node:fs/promises`, `node:path`) with zero external CLI framework bloat.
- Both packages can be copied directly into `PharosNetwork/examples/sponsored-preflight-guard` without database or custody dependencies.

---

## Zero-Secrets Hygiene Guarantee

- `.gitignore` strictly excludes `.env` and `.env.*` (only `.env.example` with blank values is committed).
- `assertNoSecrets` (`packages/sdk`), `assertNoEnvSecrets` + `redactEnvSecrets` (`packages/cli`), and `assertSafeJsonPayload` + `sanitizeErrorMessage` (`apps/cockpit`) scan every generated Markdown report, JSON receipt bundle, stdout stream, and HTTP response to block private keys or BIP-39 seed phrases while allowing public 32-byte transaction hashes and addresses.
- Browser UI (`apps/cockpit`) never requests, stores, or accepts private keys.
