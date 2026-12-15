import Link from 'next/link';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { PHAROS_ATLANTIC, WILL_PAY_SELECTOR } from '@pharos-flightcheck/sdk';
import { SiteNav } from '@/components/SiteNav';
import { SiteFooter } from '@/components/SiteFooter';
import { CopyButton } from '@/components/CopyButton';

const SDK_GUARD_CODE = `import {
  FlightCheckRpcClient,
  PHAROS_ATLANTIC,
  signSponsoredTransaction,
  withSponsorGuard,
} from '@pharos-flightcheck/sdk';

const guarded = withSponsorGuard(pharosClient, {
  rpc: new FlightCheckRpcClient({ rpcUrl: process.env.PHAROS_RPC_URL }),
  sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
  policy: { maxGasLimit: PHAROS_ATLANTIC.challengeMaxGasLimitPerTx },
});

// Enforces all 7 pre-broadcast checks locally at 0 gas before 0x53 signing
await guarded.sendSponsoredTransaction(paymentContext);`;

const SDK_POLICY_CODE = `// Native Type 0x53 RLP Signer (READY — canonical minimal RLP, 256-nonce tested)
import { create0x53Signer, decodeSponsoredTransaction } from '@pharos-flightcheck/sdk';

const signer = create0x53Signer(); // mode: 'native-0x53-rlp'
const raw0x53 = await signer.signSponsoredTx({
  ctx: paymentContext,
  sponsor: PHAROS_ATLANTIC.contracts.challengeSponsor,
  privateKey: process.env.ACCOUNT_B_PRIVATE_KEY as \`0x\${string}\`,
});
const verified = await decodeSponsoredTransaction(raw0x53);`;

const CLI_MONITOR_CMD = `pnpm cli monitor`;
const CLI_INSPECT_CMD = `pnpm cli inspect 0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b`;
const CLI_PREFLIGHT_CMD = `pnpm cli preflight \\
  --sender 0x18cc29f64a14fa0f04fe29c626259eb57317b6c7 \\
  --sponsor ${PHAROS_ATLANTIC.contracts.challengeSponsor} \\
  --target ${PHAROS_ATLANTIC.contracts.referenceApp} \\
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001`;
const CLI_VERIFY_CMD = `# Read-only dry-run proof export (no private keys required)
pnpm cli verify --dry-run --out SUBMISSION_PROOF.md

# Full live-fire A/B/C + Bonus C execution via native 0x53 RLP signer
pnpm cli verify --broadcast --out SUBMISSION_PROOF.md`;

const CLI_COMMANDS = [
  {
    name: 'monitor',
    summary: 'Queries live Pharos Atlantic block height, ChallengeSponsor locked PROS vault, SponsorRegistry, TargetedSponsor, and FaucetSponsor.',
    flags: '--json · --rpc <url>',
    command: CLI_MONITOR_CMD,
  },
  {
    name: 'inspect',
    summary: 'Decodes any Atlantic tx hash for QuotaReserved / Log 0 settlement, 0x1e0cf379 calldata, receipt.payer, and sender vs. sponsor wei deltas.',
    flags: '<txHash> · --json · --rpc <url>',
    command: CLI_INSPECT_CMD,
  },
  {
    name: 'preflight',
    summary: 'Runs all 7 deterministic pre-broadcast checks + ChallengeSponsor.checkPayment against live RPC (exits 0 on ALLOW/WARN, 2 on BLOCK).',
    flags: '--sender · --target · --data · --sponsor · --json',
    command: CLI_PREFLIGHT_CMD,
  },
  {
    name: 'verify',
    summary: 'Executes Boundary A, Boundary B, Bonus C race ordering, and ReferenceApp.run(1) Control via native 0x53 RLP signing.',
    flags: '--dry-run · --broadcast · --out <path> · --json',
    command: CLI_VERIFY_CMD,
  },
] as const;

const PAYMENT_CONTEXT_FIELDS = [
  {
    index: '1',
    name: 'chainId',
    solidityType: 'uint256',
    role: 'Must equal Pharos Atlantic Testnet 688689 (0xa8231) to block cross-chain replay.',
  },
  {
    index: '2',
    name: 'sender',
    solidityType: 'address',
    role: 'Activated EOA / smart sender checked via eth_getTransactionCount & eth_getBalance.',
  },
  {
    index: '3',
    name: 'nonce',
    solidityType: 'uint64',
    role: '64-bit unsigned sender nonce (verified byte-for-byte against Atlantic tx 0x9c0a32a1...1b93).',
  },
  {
    index: '4',
    name: 'gasLimit',
    solidityType: 'uint64',
    role: '64-bit gas ceiling capped by ChallengeSponsor.maxGasLimitPerTx (300,000) and <= 3x eth_estimateGas.',
  },
  {
    index: '5',
    name: 'maxFeePerGas',
    solidityType: 'uint256',
    role: 'EIP-1559 style fee ceiling per gas unit (wei).',
  },
  {
    index: '6',
    name: 'maxPriorityFeePerGas',
    solidityType: 'uint256',
    role: 'Priority fee tip bound per gas unit (wei).',
  },
  {
    index: '7',
    name: 'calls',
    solidityType: '(address to, uint256 value, bytes data)[]',
    role: 'Inner call batch checked for zero value isolation, target/selector allowlists, and eth_call revert safety.',
  },
  {
    index: '8',
    name: 'payerData',
    solidityType: 'bytes',
    role: 'Sponsor authorization bytes scanned for embedded foreign addresses differing from ctx.sender.',
  },
] as const;

const CONTRACTS = [
  {
    name: 'ChallengeSponsor',
    purpose: 'Step 2 primary admission sponsor (maxGasLimitPerTx = 300,000, ~410 PROS vault lock)',
    address: PHAROS_ATLANTIC.contracts.challengeSponsor,
  },
  {
    name: 'ReferenceApp',
    purpose: 'Step 2 target contract (run(uint256) = 0xa444f5e9, ZeroInput() on 0, ping())',
    address: PHAROS_ATLANTIC.contracts.referenceApp,
  },
  {
    name: 'SponsorRegistry',
    purpose: 'Shared PROS gas vault lock & withdrawal delay registry (lockedBalanceOf / maxGasPriceOf)',
    address: PHAROS_ATLANTIC.contracts.sponsorRegistry,
  },
  {
    name: 'TargetedSponsor',
    purpose: 'Legacy challenge admission sponsor (willPay)',
    address: PHAROS_ATLANTIC.contracts.targetedSponsor,
  },
  {
    name: 'FaucetSponsor',
    purpose: 'Warmup sponsor contract',
    address: PHAROS_ATLANTIC.contracts.faucetSponsor,
  },
  {
    name: 'Legacy ReferenceApp',
    purpose: 'Legacy mint(uint256) = 0xa0712d68 reference contract',
    address: PHAROS_ATLANTIC.contracts.legacyReferenceApp,
  },
] as const;

export default function SdkDocsPage() {
  return (
    <div className="min-h-dvh flex flex-col bg-[var(--ground)] text-[var(--ink)]">
      <SiteNav />

      <main className="flex-1">
        {/* Radiant Beacon Gold Top Hero Band Transitioning Smoothly into #FFFFFF */}
        <section className="bg-[linear-gradient(180deg,#FFC81E_0%,#FFE48A_52%,#FFFFFF_100%)]">
          <div className="mx-auto max-w-[1000px] px-5 pt-14 pb-12 md:pt-20 md:pb-16">
            <h1 className="max-w-[18ch] font-display text-[40px] font-semibold leading-[1.05] tracking-[-0.035em] text-[var(--ink)] sm:text-[52px]">
              Three lines to guard every 0x53 call.
            </h1>
            <p className="mt-5 max-w-[62ch] text-[17px] leading-[1.6] text-[var(--beacon-ink)] sm:text-[18px]">
              Drop Fresnel&apos;s portable <code className="telemetry-mono font-semibold">viem</code> firewall into any TypeScript client or run reproducible proof audits from any Node 24 terminal.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/cockpit"
                className="inline-flex items-center gap-2 rounded-full bg-[var(--cta)] px-5 py-3 text-sm font-semibold text-[var(--cta-ink)] transition hover:-translate-y-px hover:bg-[#262522]"
              >
                <span>Open Mission Cockpit</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <a
                href="#payment-context-abi"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--ink)]/25 bg-[var(--well)]/80 px-5 py-3 text-sm font-semibold text-[var(--ink)] backdrop-blur-sm transition hover:border-[var(--ink)]"
              >
                <span>PaymentContext ABI Spec</span>
              </a>
            </div>

            {/* 3 Crisp Overview Cards */}
            <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-3xl bg-[var(--ground)] p-6 shadow-[inset_0_0_0_1px_var(--rule)]">
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  3-Line SDK Guard
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                  <code className="telemetry-mono text-[var(--ink)]">@pharos-flightcheck/sdk</code> depends solely on <code className="telemetry-mono text-[var(--ink)]">viem</code> with zero Node-only APIs, running cleanly in browsers, serverless routes, and CLI runners.
                </p>
              </div>

              <div className="rounded-3xl bg-[var(--ground)] p-6 shadow-[inset_0_0_0_1px_var(--rule)]">
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  Zero-Bloat Node 24 CLI
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                  <code className="telemetry-mono text-[var(--ink)]">@pharos-flightcheck/cli</code> uses Node built-ins (<code className="telemetry-mono text-[var(--ink)]">node:util</code>, <code className="telemetry-mono text-[var(--ink)]">node:fs/promises</code>) for <code className="telemetry-mono text-[var(--ink)]">monitor</code>, <code className="telemetry-mono text-[var(--ink)]">inspect</code>, <code className="telemetry-mono text-[var(--ink)]">preflight</code>, and <code className="telemetry-mono text-[var(--ink)]">verify</code>.
                </p>
              </div>

              <div className="rounded-3xl bg-[var(--ground)] p-6 shadow-[inset_0_0_0_1px_var(--rule)]">
                <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  Native 0x53 RLP Signer READY
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                  Pre-configured for Atlantic v0.19.0 (<code className="telemetry-mono text-[var(--ink)]">{PHAROS_ATLANTIC.chainId}</code> · <code className="telemetry-mono text-[var(--ink)]">{PHAROS_ATLANTIC.gasSymbol}</code>), <code className="telemetry-mono text-[var(--ink)]">ChallengeSponsor</code>, <code className="telemetry-mono text-[var(--ink)]">ReferenceApp</code> (<code className="telemetry-mono text-[var(--ink)]">0xa444f5e9</code>), and 256-nonce tested canonical RLP signing.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* SDK Quickstart Code Blocks */}
        <section className="mx-auto max-w-[1000px] px-5 py-12 space-y-12">
          <div>
            <h2 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
              TypeScript SDK (withSponsorGuard)
            </h2>
            <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-[var(--muted)]">
              Wrap your Pharos sponsored client once. Every call to <code className="telemetry-mono text-[var(--ink)]">sendSponsoredTransaction</code> runs all 7 deterministic checks locally and via read-only <code className="telemetry-mono text-[var(--ink)]">eth_call</code> before signing or spending sponsor quota.
            </p>

            <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="telemetry-code-surface p-5 min-w-0">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <span className="text-xs font-semibold text-white">
                    3-Line Client Wrapper
                  </span>
                  <CopyButton
                    value={SDK_GUARD_CODE}
                    label="Copy"
                    ariaLabel="Copy withSponsorGuard client wrapper"
                    variant="dark"
                  />
                </div>
                <pre className="mt-4 overflow-x-auto text-xs leading-relaxed text-[var(--code-ink)]">
                  <code>{SDK_GUARD_CODE}</code>
                </pre>
              </div>

              <div className="telemetry-code-surface p-5 min-w-0">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <span className="text-xs font-semibold text-white">
                    Native Type 0x53 RLP Signer &amp; Envelope Codec
                  </span>
                  <CopyButton
                    value={SDK_POLICY_CODE}
                    label="Copy"
                    ariaLabel="Copy GuardPolicy configuration"
                    variant="dark"
                  />
                </div>
                <pre className="mt-4 overflow-x-auto text-xs leading-relaxed text-[var(--code-ink)]">
                  <code>{SDK_POLICY_CODE}</code>
                </pre>
              </div>
            </div>
          </div>

          {/* 4 CLI Commands */}
          <div>
            <h2 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
              CLI Commands (Node 24 · Zero External CLI Bloat)
            </h2>
            <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-[var(--muted)]">
              Every subcommand supports <code className="telemetry-mono text-[var(--ink)]">--json</code> for machine pipelines and <code className="telemetry-mono text-[var(--ink)]">--rpc &lt;url&gt;</code> (or <code className="telemetry-mono text-[var(--ink)]">PHAROS_RPC_URL</code>).
            </p>

            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              {CLI_COMMANDS.map((item) => (
                <div
                  key={item.name}
                  className="telemetry-code-surface p-5 flex flex-col justify-between min-w-0"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[var(--beacon)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--beacon-ink)]">
                          {item.name}
                        </span>
                        <span className="text-[11px] text-[#A9A59B]">
                          {item.flags}
                        </span>
                      </div>
                      <CopyButton
                        value={item.command}
                        label="Copy"
                        ariaLabel={`Copy ${item.name} CLI command`}
                        variant="dark"
                      />
                    </div>
                    <p className="mt-3 font-sans text-xs leading-relaxed text-[#C7C3B8]">
                      {item.summary}
                    </p>
                  </div>
                  <pre className="mt-3.5 overflow-x-auto rounded-xl bg-black/40 p-3 text-xs leading-relaxed text-[var(--code-ink)]">
                    <code>{item.command}</code>
                  </pre>
                </div>
              ))}
            </div>
          </div>

          {/* Ponzu /changelog-Style 2-Column ABI Specification Table */}
          <div id="payment-context-abi" className="scroll-mt-24">
            <h2 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
              PaymentContext ({WILL_PAY_SELECTOR}) ABI Specification
            </h2>

            <div className="mt-6 grid grid-cols-1 gap-8 border-t border-[var(--rule)] pt-7 md:grid-cols-[240px_minmax(0,1fr)]">
              <div className="space-y-3 text-sm text-[var(--muted)]">
                <div>
                  <div className="text-xs font-medium text-[var(--faint)]">
                    Selector
                  </div>
                  <div className="telemetry-mono mt-0.5 font-semibold text-[var(--ink)]">
                    {WILL_PAY_SELECTOR}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--faint)]">
                    Verified On-Chain Tx
                  </div>
                  <a
                    href={`${PHAROS_ATLANTIC.explorerUrl}/tx/0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="telemetry-mono mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-[var(--ink)] hover:underline"
                  >
                    <span>0x9c0a32a1...1b93</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
                <div>
                  <div className="text-xs font-medium text-[var(--faint)]">
                    Return Type
                  </div>
                  <div className="telemetry-mono mt-0.5 text-xs text-[var(--ink)]">
                    bool (admitted / declined)
                  </div>
                </div>
              </div>

              <div className="min-w-0 divide-y divide-[var(--rule)] rounded-3xl bg-[var(--tile)] px-5 py-2">
                {PAYMENT_CONTEXT_FIELDS.map((field) => (
                  <div
                    key={field.name}
                    className="py-4 grid grid-cols-1 gap-2 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-baseline"
                  >
                    <div>
                      <div className="telemetry-mono text-xs font-semibold text-[var(--ink)]">
                        {field.index}. {field.name}
                      </div>
                      <div className="telemetry-mono mt-0.5 text-[11px] text-[var(--warn)]">
                        {field.solidityType}
                      </div>
                    </div>
                    <p className="text-sm leading-relaxed text-[var(--muted)]">
                      {field.role}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Atlantic Contract Registry Table */}
          <div>
            <h2 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
              Atlantic Contract Registry ({PHAROS_ATLANTIC.chainId})
            </h2>

            <div className="mt-5 divide-y divide-[var(--rule)] rounded-3xl border border-[var(--rule)] bg-[var(--ground)] px-5 py-2">
              {CONTRACTS.map((entry) => (
                <div
                  key={entry.name}
                  className="py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="telemetry-mono text-sm font-semibold text-[var(--ink)]">
                        {entry.name}
                      </span>
                      <span className="text-xs text-[var(--muted)]">
                        {entry.purpose}
                      </span>
                    </div>
                    <div className="telemetry-mono mt-1 text-xs text-[var(--muted)] telemetry-wrap-safe">
                      {entry.address}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <CopyButton
                      value={entry.address}
                      label="Copy"
                      ariaLabel={`Copy ${entry.name} address`}
                    />
                    <a
                      href={`${PHAROS_ATLANTIC.explorerUrl}/address/${entry.address}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="fc-btn fc-btn-chip"
                    >
                      <span>Explorer</span>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
