import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { SiteNav } from '@/components/SiteNav';
import { SiteFooter } from '@/components/SiteFooter';
import { FresnelMark } from '@/components/FresnelMark';
import { LandingHeroSplitCta } from '@/components/LandingHeroActions';
import {
  LandingHeroStatusPill,
  LandingLiveStrip,
} from '@/components/LandingLiveStrip';

const PREFLIGHT_FEATURES = [
  'Validates chainId (688689) and sender activation',
  'Enforces zero call.value isolation (Boundary A3)',
  'Scans ctx.payerData for identity spoofs (Boundary A1)',
  'Caps ChallengeSponsor gasLimit at 300,000 (Boundary A2)',
  'Simulates checkPayment + willPay + ReferenceApp.run(uint256)',
] as const;

const XRAY_FEATURES = [
  'Separates SPONSOR_PAID_SUCCESS from REVERT_DRAIN',
  'Reconciles exact sender vs. sponsor PROS wei deltas',
  'Decodes ChallengeSponsor QuotaReserved & Log 0 events',
  'Unpacks 8-field willPay(ctx) (0x1e0cf379) calldata',
  'Falls back honestly to receipt-logs-only without archive state',
] as const;

const PROOF_FEATURES = [
  'Native Type 0x53 RLP Signer READY (256-nonce tested)',
  'Canonical (blockNumber, txIndex) single-winner race ordering',
  'Isolates clean Account B ReferenceApp.run(1) control baseline',
  'Imports evidence/receipts.json directly in Cockpit',
  'Runs assertNoSecrets across every proof artifact',
] as const;

const FAQ_ITEMS = [
  {
    q: 'Why can a reverted Type 0x53 transaction still drain a sponsor pool?',
    a: 'Pharos Atlantic v0.19.0 (Starter Kit v0.20.0) separates sponsor admission (willPay(PaymentContext), selector 0x1e0cf379, and ChallengeSponsor checkPayment) from inner target execution. When admission succeeds and the inner ReferenceApp.run(0) call reverts ZeroInput(), the transaction still mines as reverted and deducts gasUsed * effectiveGasPrice in PROS from SponsorRegistry.',
  },
  {
    q: 'What does Fresnel decode that atlantic.pharosscan.xyz leaves hidden?',
    a: 'Pharosscan Transaction Overview does not currently display Type 0x53 sponsorship settlement or identify which sponsor paid gas. Fresnel correlates receipt.payer, ChallengeSponsor QuotaReserved events, TargetedSponsor Log 0 topics, decoded willPay(ctx) calldata, and sender vs. sponsor wei deltas.',
  },
  {
    q: 'How does withSponsorGuard block unsafe transactions at zero gas?',
    a: 'Before signing a Type 0x53 RLP envelope, withSponsorGuard executes 7 deterministic local and eth_call checks: chain ID, sender activation, value isolation, target/selector allowlists, payerData identity scanning, gas-cap sizing (300,000 for ChallengeSponsor), and parallel checkPayment/willPay + inner target simulation.',
  },
  {
    q: 'Is the native Type 0x53 RLP signer ready for ChallengeSponsor live execution?',
    a: 'Yes. signSponsoredTransaction and decodeSponsoredTransaction implement the exact 11-field senderDigest, 9-field 0x00 payerAuthDigest, canonical minimal RLP (0n -> 0x, leading-zero scalar stripping on r/s), and 14-field Type 0x53 envelope, verified across a 256-nonce roundtrip test suite.',
  },
  {
    q: 'What happens when public Atlantic RPC lacks historical archive state?',
    a: 'When blockNumber - 1 state balances are unavailable on a non-archive RPC endpoint, Fresnel never fabricates or interpolates wei deltas. It reports evidenceSource: receipt-logs-only with null balance deltas, while pnpm cli verify records live pre/post snapshots during broadcast.',
  },
  {
    q: 'Does the web application ever request or store private keys?',
    a: 'No. The Cockpit and all Next.js API routes are strictly read-only and stateless. Private-key signing happens exclusively in your local terminal via pnpm cli verify, and assertNoSecrets scans every Markdown and JSON output before write or export.',
  },
] as const;

export default function LandingPage() {
  return (
    <div className="min-h-dvh flex flex-col bg-[var(--ground)] text-[var(--ink)]">
      <SiteNav />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-[var(--ground)]">
          <div
            aria-hidden="true"
            className="hero-dot-grid pointer-events-none absolute inset-0"
          />
          <div className="relative mx-auto max-w-[1000px] px-5 pt-12 pb-8 text-center md:pt-20">
            <div className="flex justify-center">
              <LandingHeroStatusPill />
            </div>

            <h1 className="mx-auto mt-6 max-w-[16ch] font-display text-[42px] font-semibold leading-[1.05] tracking-[-0.035em] text-[var(--ink)] sm:text-[56px] lg:text-[72px]">
              See every wei before a sponsor slot burns.
            </h1>

            <p className="mx-auto mt-6 max-w-[640px] text-[18px] leading-[1.6] text-[var(--muted)] md:text-[19px]">
              Fresnel catches revert drains, spoofed payerData, and gas-cap lockups before broadcast — then decodes sender-vs-sponsor fee attribution that Pharosscan leaves hidden.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <LandingHeroSplitCta />
              <Link
                href="/sdk"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--outline)] bg-[var(--ground)] px-5 py-3 text-sm font-semibold text-[var(--ink)] transition hover:-translate-y-px hover:border-[var(--ink)] whitespace-nowrap"
              >
                <span>SDK &amp; CLI</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            <figure className="mx-auto mt-10 max-w-[820px]">
              <img
                src="/images/fresnel-lens-hero.jpg"
                alt="Halftone editorial illustration of a stepped Fresnel lighthouse lens refracting golden light beams"
                className="block h-auto w-full select-none mix-blend-multiply"
              />
            </figure>
          </div>
        </section>

        {/* 3-Column Ponzu /pricing-Style Track 2 Architecture Cards */}
        <section
          aria-label="Track 2 Core Capabilities"
          className="mx-auto max-w-[1000px] px-5 py-16"
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 items-stretch">
            {/* Left Card: Preflight Guard */}
            <div className="flex flex-col justify-between rounded-3xl bg-[var(--ground)] p-7 shadow-[inset_0_0_0_1px_var(--rule)]">
              <div>
                <h2 className="font-display text-xl font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  Preflight Guard
                </h2>
                <div className="mt-4 flex flex-wrap items-baseline gap-2">
                  <span className="font-display text-4xl font-semibold tracking-[-0.03em] text-[var(--ink)]">
                    7 checks
                  </span>
                  <span className="text-sm text-[var(--muted)]">
                    / 0 gas cost
                  </span>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-[var(--muted)]">
                  Local and <code className="telemetry-mono text-[var(--ink)]">eth_call</code> firewall stopping reverts, spoofs, and quota traps before signing.
                </p>

                <ul className="mt-6 space-y-3 text-sm text-[var(--ink)]">
                  {PREFLIGHT_FEATURES.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check
                        size={16}
                        className="mt-0.5 shrink-0 text-[var(--ok)]"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href="/cockpit#preflight"
                className="mt-8 inline-flex w-full items-center justify-center rounded-full border border-[var(--outline)] bg-[var(--ground)] px-5 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--ink)] hover:bg-[var(--tile)]"
              >
                Run Preflight
              </Link>
            </div>

            {/* Center Card (Highlighted): Fee-Attribution X-Ray */}
            <div className="relative flex flex-col justify-between rounded-3xl bg-[var(--tile)] p-7 shadow-[inset_0_0_0_1.5px_var(--beacon)]">
              <span className="absolute -top-3 left-6 rounded-full bg-[var(--beacon)] px-3 py-1 text-xs font-semibold tracking-tight text-[var(--ink)]">
                Solves Explorer Gap
              </span>

              <div>
                <h2 className="font-display text-xl font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  Fee-Attribution X-Ray
                </h2>
                <div className="mt-4 flex flex-wrap items-baseline gap-2">
                  <span className="font-display text-4xl font-semibold tracking-[-0.03em] text-[var(--ink)]">
                    Wei-exact
                  </span>
                  <span className="text-sm text-[var(--muted)]">
                    / archive + log proof
                  </span>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-[var(--muted)]">
                  Decodes sender-vs-sponsor gas settlement that Pharosscan omits on Type <code className="telemetry-mono text-[var(--ink)]">0x53</code> receipts.
                </p>

                <ul className="mt-6 space-y-3 text-sm text-[var(--ink)]">
                  {XRAY_FEATURES.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check
                        size={16}
                        className="mt-0.5 shrink-0 text-[var(--ok)]"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href="/cockpit#xray"
                className="mt-8 inline-flex w-full items-center justify-center rounded-full bg-[var(--cta)] px-5 py-2.5 text-sm font-semibold text-[var(--cta-ink)] transition hover:-translate-y-px hover:bg-[#262522]"
              >
                Inspect Live Tx
              </Link>
            </div>

            {/* Right Card: Bonus C & Proof Pack */}
            <div className="flex flex-col justify-between rounded-3xl bg-[var(--ground)] p-7 shadow-[inset_0_0_0_1px_var(--rule)]">
              <div>
                <h2 className="font-display text-xl font-semibold tracking-[-0.02em] text-[var(--ink)]">
                  Bonus C &amp; Proof Pack
                </h2>
                <div className="mt-4 flex flex-wrap items-baseline gap-2">
                  <span className="font-display text-4xl font-semibold tracking-[-0.03em] text-[var(--ink)]">
                    1 command
                  </span>
                  <span className="text-sm text-[var(--muted)]">
                    / SUBMISSION_PROOF.md
                  </span>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-[var(--muted)]">
                  End-to-end boundary verification, slot-race ordering, and secret-free judge export.
                </p>

                <ul className="mt-6 space-y-3 text-sm text-[var(--ink)]">
                  {PROOF_FEATURES.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check
                        size={16}
                        className="mt-0.5 shrink-0 text-[var(--ok)]"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href="/cockpit#proof"
                className="mt-8 inline-flex w-full items-center justify-center rounded-full border border-[var(--outline)] bg-[var(--ground)] px-5 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--ink)] hover:bg-[var(--tile)]"
              >
                Open Proof Lab
              </Link>
            </div>
          </div>
        </section>

        {/* Live Atlantic Telemetry & Verified Contracts Strip */}
        <LandingLiveStrip />

        {/* Ponzu-Style Open <dl> FAQ */}
        <section
          aria-labelledby="faq-heading"
          className="mx-auto max-w-[780px] px-5 py-14"
        >
          <h2
            id="faq-heading"
            className="font-display text-[32px] font-semibold tracking-[-0.025em] text-[var(--ink)]"
          >
            Questions
          </h2>

          <dl className="mt-8 border-b border-[var(--rule)]">
            {FAQ_ITEMS.map((item) => (
              <div
                key={item.q}
                className="border-t border-[var(--rule)] py-5"
              >
                <dt className="text-base font-semibold leading-snug text-[var(--ink)]">
                  {item.q}
                </dt>
                <dd className="mt-2 text-sm leading-[1.65] text-[var(--muted)]">
                  {item.a}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Ponzu-Style Bottom CTA */}
        <section className="mx-auto max-w-[1000px] px-5 py-20 text-center">
          <FresnelMark
            size={72}
            spinOnHover
            className="mx-auto text-[var(--beacon)]"
          />
          <h2 className="mx-auto mt-6 max-w-[18ch] font-display text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] text-[var(--ink)] md:text-[52px]">
            Start building gasless with fresnel
          </h2>
          <div className="mt-8 flex justify-center">
            <div className="inline-flex max-w-full flex-col sm:flex-row items-stretch sm:items-center rounded-2xl sm:rounded-full bg-[var(--cta)] text-[var(--cta-ink)] shadow-sm">
              <Link
                href="/cockpit"
                className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white hover:opacity-90 transition-opacity rounded-t-2xl sm:rounded-t-none sm:rounded-l-full whitespace-nowrap"
              >
                <span>Launch Live Cockpit</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <span
                className="hidden sm:block h-5 w-px bg-white/20 shrink-0"
                aria-hidden="true"
              />
              <Link
                href="/sdk"
                className="inline-flex items-center justify-center gap-2 border-t border-white/15 sm:border-t-0 px-6 py-3 text-sm font-semibold text-[#E8E6E0] hover:text-white transition-colors rounded-b-2xl sm:rounded-b-none sm:rounded-r-full whitespace-nowrap"
              >
                <span>SDK &amp; CLI</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
