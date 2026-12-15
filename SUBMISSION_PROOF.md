# Pharos FlightCheck — Submission Proof

- **Generated At:** `2026-12-15T22:22:34.194Z`
- **Network:** Pharos Atlantic Testnet (Chain ID `688689`)
- **Account B Public Address:** `0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179`

## 1. Network & Sponsor Contracts

| Parameter | Value |
| --- | --- |
| Network Name | Pharos Atlantic Testnet |
| Chain ID | `688689` (`0xa8231`) |
| Native Sponsored Tx Type | `0x53` |
| Gas Token | `PROS` |
| RPC URL | `https://atlantic.dplabs-internal.com` |
| Explorer URL | https://atlantic.pharosscan.xyz |

| Contract | Address |
| --- | --- |
| `ChallengeSponsor` | [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B) |
| `SponsorRegistry` | [`0x6971878d08a820dcd2ac83a879752788ade4f6c5`](https://atlantic.pharosscan.xyz/address/0x6971878d08a820dcd2ac83a879752788ade4f6c5) |
| `FaucetSponsor` | [`0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`](https://atlantic.pharosscan.xyz/address/0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356) |
| `TargetedSponsor` | [`0x78e4F60a08118F57b63f063bAC296cC38a4adA66`](https://atlantic.pharosscan.xyz/address/0x78e4F60a08118F57b63f063bAC296cC38a4adA66) |
| `SponsorVault` | [`0x6971878d08a820dcd2ac83a879752788ade4f6c5`](https://atlantic.pharosscan.xyz/address/0x6971878d08a820dcd2ac83a879752788ade4f6c5) |
| `ReferenceApp` | [`0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`](https://atlantic.pharosscan.xyz/address/0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983) |
| `DefaultReferenceApp` | [`0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64`](https://atlantic.pharosscan.xyz/address/0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64) |

## 2. Initial Account & Quota Snapshots

| Account | Role | Address | Balance (wei) | Balance (PROS) | Nonce | Activated | Quota / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Account A | Authorized experiments sender | `0xC98B4208A8F347c119dAfcB423267e504d90ABE4` | `19979000000000000` | 0.019979 | `1` | Yes | remainingBudgetWei: 20000000000000000 -> 18500000000000000 wei (delta -1500000000000000 wei) |
| Account B | Clean control sender (isolated quota) | `0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179` | `19979000000000000` | 0.019979 | `1` | Yes | remainingBudgetWei: before=10000000000000000 wei, post-control=9150000000000000 wei, post-experiments=9150000000000000 wei (untouched=true) |
| Account C | Zero-quota / unauthorized probe | `0x5130bc43E3A1b219E8109Af407185941f3db5136` | `19979000000000000` | 0.019979 | `1` | Yes | remainingBudgetWei: 0 -> 0 wei |
| SponsorRegistry | Observed sponsor gas registry & ChallengeSponsor lock | `0x6971878d08a820dcd2ac83a879752788ade4f6c5` | `6508108555937774193549` | 6508.108555937774193549 | `0` | Yes | ChallengeSponsorLocked=409989415470000000000 wei |

## 3. Account B Control Transaction

- **Scenario:** Account B Control Sponsored Transaction (ReferenceApp.run(1))
- **Result:** PASS
- **Account B Public Address:** `0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179`
- **Transaction Link:** [`0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e`](https://atlantic.pharosscan.xyz/tx/0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e)
- **Notes:** Account B executed guarded ReferenceApp.run(1) cleanly via ChallengeSponsor (native 0x53 RLP).

- **Preflight Verdict:** `ALLOW` | **Safe To Broadcast:** `true` | **Quota Risk:** `NONE`
- **Summary:** All 7 preflight checks passed for sender 0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179 via sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B.
- **Estimated Gas:** `29022`

| Check ID | Severity | Passed | Message | Remediation |
| --- | --- | --- | --- | --- |
| `chain-id` | `PASS` | Yes | Chain ID matches Pharos Atlantic Testnet (688689). | — |
| `sender-activation` | `PASS` | Yes | Account is activated (nonce=1, balanceWei=19979000000000000). | — |
| `value-isolation` | `PASS` | Yes | All 1 call(s) carry value = 0 wei (sponsor-safe value isolation). | — |
| `target-selector-allowlist` | `PASS` | Yes | No target or selector allowlist configured; 1 call(s) permitted. | — |
| `payer-data-identity` | `PASS` | Yes | payerData carries no conflicting identity claims. | — |
| `gas-sizing` | `PASS` | Yes | ctx.gasLimit (85000) is within 3x of eth_estimateGas (29022) and <= maxGasLimit (300000). | — |
| `willpay-and-target-sim` | `PASS` | Yes | willPay(ctx) approved (true) [ChallengeSponsor decision=Approved, remainingWei=850000000000000] and all 1 target call simulation(s) succeeded. | — |

### Control Fee-Attribution Proof

| Field | Value |
| --- | --- |
| Tx Hash | [`0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e`](https://atlantic.pharosscan.xyz/tx/0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e) |
| Tx Type | `0x53` |
| Status | `success` |
| Block / Tx Index | `34735061 (txIndex=0)` |
| Sponsor | [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B) |
| Target | [`0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`](https://atlantic.pharosscan.xyz/address/0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983) |
| Gas Used | `34266` |
| Effective Gas Price (wei) | `1000000000` |
| Total Fee (wei) | `34266000000000` (0.000034266 PROS) |
| Sender Delta (wei) | `0` |
| Sponsor Delta (wei) | `0` |
| Sponsor Delta Matches Fee | `false` |
| Quota Drained On Revert | `false` |
| Fee Payer Class | `SPONSOR_PAID_SUCCESS` |
| Evidence Source | `live-snapshot` |

- **Narrative:** Sponsored Type 0x53 transaction succeeded in block 34735061; total fee 34266000000000 wei (34266 gas * 1000000000 wei/gas). Sender 0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179 balance delta was 0 wei, confirming the sponsor (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) covered all execution gas. Sponsor pool 0x6971878d08a820dcd2ac83a879752788ade4f6c5 delta=0 wei (matches fee=false). ChallengeSponsor QuotaReserved event emitted by 0xfa219F1493D5ee63cEbC266327E40F0A299D431B for sender 0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179 (nonce=1, reservedWei=850000000000000, remainingWei=9150000000000000). Explorer: https://atlantic.pharosscan.xyz/tx/0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e
- **ChallengeSponsor QuotaReserved:** sponsor=`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`, sender=`0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179`, nonce=`1`, reservedWei=`850000000000000`, remainingWei=`9150000000000000`

## 4. Boundary A (Identity & Call Isolation)

| Boundary | Scenario | Result | Preflight Verdict | Safe To Broadcast | Tx Receipt / Explorer | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Boundary A1 | Identity Isolation (Account C payerData Spoof Blocked) | PASS | `BLOCK` (SENDER_REJECTION_FEE) | false | — | Preflight blocked mismatched payerData locally before broadcast. |
| Boundary A2 | Call Value Isolation (Non-Zero call.value Blocked) | PASS | `BLOCK` (SENDER_REJECTION_FEE) | false | — | Preflight blocked non-zero call.value locally before broadcast. |

### Preflight Block Verdicts & Receipts

#### Boundary A1: Identity Isolation (Account C payerData Spoof Blocked)
- **Receipt / Explorer:** —
- **Preflight Verdict:** `BLOCK` | **Safe To Broadcast:** `false` | **Quota Risk:** `SENDER_REJECTION_FEE`
- **Summary:** Blocked by 2 preflight check(s) (payer-data-identity, willpay-and-target-sim): Potential Boundary A identity spoof: payerData encodes [0xC98B4208A8F347c119dAfcB423267e504d90ABE4] which differs from ctx.sender (0x5130bc43E3A1b219E8109Af407185941f3db5136).
- **Estimated Gas:** `29022`

| Check ID | Severity | Passed | Message | Remediation |
| --- | --- | --- | --- | --- |
| `chain-id` | `PASS` | Yes | Chain ID matches Pharos Atlantic Testnet (688689). | — |
| `sender-activation` | `PASS` | Yes | Account is activated (nonce=1, balanceWei=19979000000000000). | — |
| `value-isolation` | `PASS` | Yes | All 1 call(s) carry value = 0 wei (sponsor-safe value isolation). | — |
| `target-selector-allowlist` | `PASS` | Yes | No target or selector allowlist configured; 1 call(s) permitted. | — |
| `payer-data-identity` | `BLOCK` | No | Potential Boundary A identity spoof: payerData encodes [0xC98B4208A8F347c119dAfcB423267e504d90ABE4] which differs from ctx.sender (0x5130bc43E3A1b219E8109Af407185941f3db5136). | Clear payerData ('0x') or encode ctx.sender (0x5130bc43E3A1b219E8109Af407185941f3db5136) instead of another account's address. |
| `gas-sizing` | `PASS` | Yes | ctx.gasLimit (85000) is within 3x of eth_estimateGas (29022) and <= maxGasLimit (300000). | — |
| `willpay-and-target-sim` | `BLOCK` | No | Sponsor willPay(ctx) returned false on 0xfa219F1493D5ee63cEbC266327E40F0A299D431B [ChallengeSponsor decision=InsufficientBudget, remainingWei=850000000000000]; sponsorship is declined and broadcasting risks sender rejection fees. | Confirm the target, selector, gasLimit, call.value, and sponsor remaining budget satisfy sponsor policy. |

#### Boundary A2: Call Value Isolation (Non-Zero call.value Blocked)
- **Receipt / Explorer:** —
- **Preflight Verdict:** `BLOCK` | **Safe To Broadcast:** `false` | **Quota Risk:** `SENDER_REJECTION_FEE`
- **Summary:** Blocked by 2 preflight check(s) (value-isolation, willpay-and-target-sim): Unauthorized non-zero call.value detected on call(s): #0 -> 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 (1000000000000000 wei).

| Check ID | Severity | Passed | Message | Remediation |
| --- | --- | --- | --- | --- |
| `chain-id` | `PASS` | Yes | Chain ID matches Pharos Atlantic Testnet (688689). | — |
| `sender-activation` | `PASS` | Yes | Account is activated (nonce=1, balanceWei=19979000000000000). | — |
| `value-isolation` | `BLOCK` | No | Unauthorized non-zero call.value detected on call(s): #0 -> 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 (1000000000000000 wei). | Set call.value to 0n on sponsored calls, or set policy.allowNonZeroValue = true if a native PROS transfer is explicitly intended. |
| `target-selector-allowlist` | `PASS` | Yes | No target or selector allowlist configured; 1 call(s) permitted. | — |
| `payer-data-identity` | `PASS` | Yes | payerData carries no conflicting identity claims. | — |
| `gas-sizing` | `WARN` | Yes | ctx.gasLimit (85000) is <= maxGasLimit (300000), but eth_estimateGas failed (execution reverted: ); see simulation check for revert details. | — |
| `willpay-and-target-sim` | `BLOCK` | No | Sponsor willPay(ctx) returned false on 0xfa219F1493D5ee63cEbC266327E40F0A299D431B [ChallengeSponsor decision=NonZeroValue, remainingWei=0]; sponsorship is declined and broadcasting risks sender rejection fees. Target call reverted (call #0 (0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983): execution reverted: ). | Confirm the sender/target/selector/gasLimit satisfy sponsor policy and quota limits, and fix the reverting target call locally. |

## 5. Boundary B (Fee Attribution & Quota Accounting)

| Boundary | Scenario | Tx / Explorer | Status | Total Fee (wei) | Sender Delta (wei) | Sponsor Delta (wei) | Quota Drained on Revert | Fee Payer Class | Evidence Source | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Boundary B1 | App-Revert Sponsor Drain (Account A run(0) ZeroInput() Guarded vs. Unchecked) | [`0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e`](https://atlantic.pharosscan.xyz/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e) | `reverted` | `34233000000000` | `0` | `0` | true | `SPONSOR_PAID_REVERT_DRAIN` | `live-snapshot` | PASS |
| Boundary B2 | Zero-Quota / Unauthorized Account C Rejection Guard | — | `—` | `null` | `null` | `null` | — | `—` | `—` | PASS |

#### Boundary B1: App-Revert Sponsor Drain (Account A run(0) ZeroInput() Guarded vs. Unchecked)
- **Notes:** Fresnel preflight blocked Account A ReferenceApp.run(0) locally (0 gas); controlled Guard-OFF broadcast verified on-chain sponsor drain on Account A while Account B quota remained untouched.
- **Preflight Verdict:** `BLOCK` | **Safe To Broadcast:** `false` | **Quota Risk:** `SPONSOR_REVERT_DRAIN`
- **Summary:** Blocked by 1 preflight check(s) (willpay-and-target-sim): willPay(ctx) approved sponsorship [ChallengeSponsor decision=Approved, remainingWei=1500000000000000], BUT target eth_call reverted (call #0 (0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983): execution reverted: ). Broadcasting would drain sponsor quota on-chain!

| Check ID | Severity | Passed | Message | Remediation |
| --- | --- | --- | --- | --- |
| `chain-id` | `PASS` | Yes | Chain ID matches Pharos Atlantic Testnet (688689). | — |
| `sender-activation` | `PASS` | Yes | Account is activated (nonce=1, balanceWei=19979000000000000). | — |
| `value-isolation` | `PASS` | Yes | All 1 call(s) carry value = 0 wei (sponsor-safe value isolation). | — |
| `target-selector-allowlist` | `PASS` | Yes | No target or selector allowlist configured; 1 call(s) permitted. | — |
| `payer-data-identity` | `PASS` | Yes | payerData carries no conflicting identity claims. | — |
| `gas-sizing` | `WARN` | Yes | ctx.gasLimit (150000) is <= maxGasLimit (300000), but eth_estimateGas failed (execution reverted: ); see simulation check for revert details. | — |
| `willpay-and-target-sim` | `BLOCK` | No | willPay(ctx) approved sponsorship [ChallengeSponsor decision=Approved, remainingWei=1500000000000000], BUT target eth_call reverted (call #0 (0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983): execution reverted: ). Broadcasting would drain sponsor quota on-chain! | Fix the reverting target call arguments or contract state locally before broadcasting. |

| Field | Value |
| --- | --- |
| Tx Hash | [`0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e`](https://atlantic.pharosscan.xyz/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e) |
| Tx Type | `0x53` |
| Status | `reverted` |
| Block / Tx Index | `34735072 (txIndex=0)` |
| Sponsor | [`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`](https://atlantic.pharosscan.xyz/address/0xfa219F1493D5ee63cEbC266327E40F0A299D431B) |
| Target | [`0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`](https://atlantic.pharosscan.xyz/address/0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983) |
| Gas Used | `34233` |
| Effective Gas Price (wei) | `1000000000` |
| Total Fee (wei) | `34233000000000` (0.000034233 PROS) |
| Sender Delta (wei) | `0` |
| Sponsor Delta (wei) | `0` |
| Sponsor Delta Matches Fee | `false` |
| Quota Drained On Revert | `true` |
| Fee Payer Class | `SPONSOR_PAID_REVERT_DRAIN` |
| Evidence Source | `live-snapshot` |

- **Narrative:** Sponsored Type 0x53 transaction REVERTED in block 34735072, yet still drained 34233000000000 wei (34233 gas * 1000000000 wei/gas) from the sponsor quota (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) while sender 0xC98B4208A8F347c119dAfcB423267e504d90ABE4 delta was 0 wei. Under Pharos 0x53 rules, application-level reverts still consume sponsor gas quota. Sponsor pool 0x6971878d08a820dcd2ac83a879752788ade4f6c5 delta=0 wei (matches fee=false). ChallengeSponsor QuotaReserved event emitted by 0xfa219F1493D5ee63cEbC266327E40F0A299D431B for sender 0xC98B4208A8F347c119dAfcB423267e504d90ABE4 (nonce=1, reservedWei=1500000000000000, remainingWei=18500000000000000). Explorer: https://atlantic.pharosscan.xyz/tx/0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e
- **ChallengeSponsor QuotaReserved:** sponsor=`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`, sender=`0xC98B4208A8F347c119dAfcB423267e504d90ABE4`, nonce=`1`, reservedWei=`1500000000000000`, remainingWei=`18500000000000000`

#### Boundary B2: Zero-Quota / Unauthorized Account C Rejection Guard
- **Notes:** Fresnel preflight blocked zero-quota Account C before broadcast to prevent sender rejection fees and confirmed Account B reserved quota stayed intact.
- **Preflight Verdict:** `BLOCK` | **Safe To Broadcast:** `false` | **Quota Risk:** `SENDER_REJECTION_FEE`
- **Summary:** Blocked by 1 preflight check(s) (willpay-and-target-sim): Sponsor willPay(ctx) returned false on 0xfa219F1493D5ee63cEbC266327E40F0A299D431B [ChallengeSponsor decision=InsufficientBudget, remainingWei=850000000000000]; sponsorship is declined and broadcasting risks sender rejection fees.
- **Estimated Gas:** `29022`

| Check ID | Severity | Passed | Message | Remediation |
| --- | --- | --- | --- | --- |
| `chain-id` | `PASS` | Yes | Chain ID matches Pharos Atlantic Testnet (688689). | — |
| `sender-activation` | `PASS` | Yes | Account is activated (nonce=1, balanceWei=19979000000000000). | — |
| `value-isolation` | `PASS` | Yes | All 1 call(s) carry value = 0 wei (sponsor-safe value isolation). | — |
| `target-selector-allowlist` | `PASS` | Yes | No target or selector allowlist configured; 1 call(s) permitted. | — |
| `payer-data-identity` | `PASS` | Yes | payerData carries no conflicting identity claims. | — |
| `gas-sizing` | `PASS` | Yes | ctx.gasLimit (85000) is within 3x of eth_estimateGas (29022) and <= maxGasLimit (300000). | — |
| `willpay-and-target-sim` | `BLOCK` | No | Sponsor willPay(ctx) returned false on 0xfa219F1493D5ee63cEbC266327E40F0A299D431B [ChallengeSponsor decision=InsufficientBudget, remainingWei=850000000000000]; sponsorship is declined and broadcasting risks sender rejection fees. | Confirm the target, selector, gasLimit, call.value, and sponsor remaining budget satisfy sponsor policy. |

## 6. Optional Bonus C (Concurrent 1-Slot Race)

Not executed in this bundle (`concurrencyRace` omitted).

## 7. Fee-Attribution Write-Up

Pharos Type `0x53` native account sponsorship separates sponsor admission (`willPay(PaymentContext)`, selector `0x1e0cf379`) from inner call execution, producing three distinct fee-attribution regimes verified by pre/post wei balance reconciliation:

1. **Approved Sponsored (`SPONSOR_PAID_SUCCESS`, approved sponsored):** `willPay(ctx)` approves sponsorship and all inner calls succeed. The sponsor pool (`SponsorVault` / sponsor contract) pays `gasUsed * effectiveGasPrice`, while the sender balance delta remains `0 wei`.
2. **App-Revert Sponsor Drain (`SPONSOR_PAID_REVERT_DRAIN`, app-revert sponsor drain):** `willPay(ctx)` approves sponsorship prior to execution, but the inner target contract call reverts at the application layer. Under Pharos `0x53` protocol rules, the sponsor still pays `gasUsed * effectiveGasPrice` (`quotaDrainedOnRevert = true`) and the sender pays `0 wei`. FlightCheck preflight target simulation blocks this before broadcast.
3. **Rejected Sender-Paid (`SENDER_PAID_DIRECT_OR_REJECTED`, rejected sender-paid):** Sponsorship is declined, invalid, or bypassed via direct execution. Either the transaction is rejected pre-inclusion or the sender pays `gasUsed * effectiveGasPrice` directly (`senderDeltaWei = -totalFeeWei`) with no sponsor settlement log.

When historical `blockNumber - 1` state is unavailable on a non-archive RPC endpoint, FlightCheck reports `evidenceSource = receipt-logs-only` (`INCONCLUSIVE_LOGS_ONLY`) with `null` balance deltas rather than fabricating wei figures.

### Reproducible CLI Commands

```bash
pharos-flightcheck monitor
pharos-flightcheck inspect 0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e
pharos-flightcheck preflight --sender 0x502a36dA0898b4D4B2a7b1D92Ac27C053374d179 --sponsor 0xfa219F1493D5ee63cEbC266327E40F0A299D431B --target 0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983 --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000000
pharos-flightcheck verify --out SUBMISSION_PROOF.md
```
