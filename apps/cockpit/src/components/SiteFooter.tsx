import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { FresnelMark } from './FresnelMark';

const PRODUCT_LINKS = [
  { label: 'Overview', href: '/' },
  { label: 'Mission Cockpit', href: '/cockpit' },
  { label: 'Preflight Guard', href: '/cockpit#preflight' },
  { label: 'Fee-Attribution X-Ray', href: '/cockpit#xray' },
  { label: 'SDK & CLI', href: '/sdk' },
] as const;

const PHAROS_LINKS = [
  {
    label: 'Atlantic Explorer',
    href: 'https://atlantic.pharosscan.xyz',
    external: true,
  },
  {
    label: 'Pharos Docs',
    href: 'https://docs.pharosnetwork.xyz/',
    external: true,
  },
  {
    label: 'Pharos Examples',
    href: 'https://github.com/PharosNetwork/examples',
    external: true,
  },
  {
    label: 'Submission Proof',
    href: '/cockpit#proof',
    external: false,
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--rule)] bg-[var(--ground)]">
      <div className="mx-auto max-w-[1000px] px-5 pt-14 pb-10 md:px-8">
        <div className="grid grid-cols-1 gap-x-20 gap-y-10 md:grid-cols-[minmax(0,1fr)_auto_auto]">
          <div className="min-w-0">
            <Link
              href="/"
              className="group inline-flex items-center gap-2 text-[var(--ink)] rounded-full py-1 pr-2"
            >
              <FresnelMark
                size={24}
                spinOnHover
                className="shrink-0 text-[var(--ink)]"
              />
              <span className="font-display text-[20px] font-bold lowercase leading-none tracking-[-0.04em]">
                fresnel
              </span>
            </Link>
            <p className="mt-3 max-w-[34ch] text-sm leading-relaxed text-[var(--muted)]">
              Pre-broadcast 0x53 firewall and wei-level fee attribution for Pharos Atlantic Testnet.
            </p>
          </div>

          <div>
            <div className="mb-3.5 text-[13px] font-medium text-[var(--faint)]">
              Product
            </div>
            <ul className="space-y-2.5 text-sm">
              {PRODUCT_LINKS.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="footer-link">
                    <span>{item.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className="mb-3.5 text-[13px] font-medium text-[var(--faint)]">
              Pharos
            </div>
            <ul className="space-y-2.5 text-sm">
              {PHAROS_LINKS.map((item) => (
                <li key={item.href}>
                  {item.external ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="footer-link"
                    >
                      <span>{item.label}</span>
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  ) : (
                    <Link href={item.href} className="footer-link">
                      <span>{item.label}</span>
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Full-bleed seamless halftone horizon strip */}
      <div className="relative w-full overflow-hidden bg-[var(--ground)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-14 bg-gradient-to-b from-[var(--ground)] to-transparent"
        />
        <img
          src="/images/fresnel-horizon-footer.jpg"
          alt=""
          aria-hidden="true"
          className="block h-[180px] w-full select-none object-cover object-bottom mix-blend-multiply pointer-events-none sm:h-[220px] md:h-[260px]"
        />
      </div>

      {/* Crisp Bottom Credit Bar */}
      <div className="border-t border-[var(--rule)] bg-[var(--ground)]">
        <div className="mx-auto flex max-w-[1000px] flex-wrap items-center justify-between gap-2 px-5 py-4 text-xs text-[var(--muted)] md:px-8">
          <span className="telemetry-mono font-medium text-[var(--ink)]">
            Fresnel · Pharos Atlantic Testnet 688689
          </span>
          <span className="telemetry-mono text-[var(--muted)]">
            Open Source MIT · Zero Secrets
          </span>
        </div>
      </div>
    </footer>
  );
}
