'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { FresnelMark } from './FresnelMark';

const NAV_LINKS = [
  { label: 'Overview', href: '/' },
  { label: 'Cockpit', href: '/cockpit' },
  { label: 'SDK & CLI', href: '/sdk' },
  { label: 'Proof', href: '/cockpit#proof' },
] as const;

export function SiteNav() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const updateScroll = () => {
      setScrolled(window.scrollY > 16);
    };
    updateScroll();
    window.addEventListener('scroll', updateScroll, { passive: true });
    return () => window.removeEventListener('scroll', updateScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    if (href === '/cockpit') return pathname === '/cockpit';
    if (href === '/sdk') return pathname === '/sdk';
    return false;
  };

  return (
    <header
      className={`sticky top-0 z-40 w-full transition-[padding] duration-300 [transition-timing-function:cubic-bezier(0.2,0.8,0.2,1)] ${
        scrolled ? 'px-4 pt-3' : 'px-0 pt-0'
      }`}
    >
      <div
        className={`mx-auto flex items-center justify-between transition-all duration-300 [transition-timing-function:cubic-bezier(0.2,0.8,0.2,1)] ${
          scrolled
            ? 'nav-pill h-[56px] max-w-[1040px] rounded-full px-4 md:px-6'
            : 'h-[82px] max-w-[1440px] bg-[color-mix(in_srgb,var(--ground)_90%,transparent)] px-5 md:px-16 backdrop-blur-sm'
        }`}
      >
        <Link
          href="/"
          className="group inline-flex items-center gap-2.5 rounded-full py-1 pr-2 text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--ink)]"
        >
          <FresnelMark
            size={28}
            spinOnHover
            className="shrink-0 text-[var(--ink)]"
          />
          <span className="font-display text-[22px] font-bold lowercase leading-none tracking-[-0.04em] text-[var(--ink)]">
            fresnel
          </span>
        </Link>

        {/* Desktop Nav */}
        <nav
          aria-label="Primary Navigation"
          className="hidden items-center gap-1 md:flex"
        >
          {NAV_LINKS.map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`rounded-full px-3.5 py-1.5 text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--tile)] font-semibold text-[var(--ink)]'
                    : 'font-medium text-[var(--muted)] hover:bg-[color-mix(in_srgb,var(--tile)_65%,transparent)] hover:text-[var(--ink)]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}

          <Link
            href="/cockpit"
            className="ml-3 rounded-full bg-[var(--cta)] px-4 py-2 text-sm font-semibold text-[var(--cta-ink)] transition hover:-translate-y-px hover:bg-[#262522] whitespace-nowrap"
          >
            Launch Cockpit
          </Link>
        </nav>

        {/* Mobile Menu Toggle */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-drawer"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--well)] text-[var(--ink)] transition hover:border-[var(--ink)] md:hidden"
        >
          {mobileOpen ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Menu size={18} aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Mobile Frosted-Glass Dropdown Drawer */}
      {mobileOpen && (
        <div
          id="mobile-nav-drawer"
          className="mx-auto mt-2 max-w-[1040px] px-4 md:hidden"
        >
          <nav
            aria-label="Mobile Navigation"
            className="nav-pill rounded-3xl p-4 flex flex-col gap-1.5"
          >
            {NAV_LINKS.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`rounded-2xl px-4 py-3 text-sm transition-colors ${
                    active
                      ? 'bg-[var(--tile)] font-semibold text-[var(--ink)]'
                      : 'font-medium text-[var(--muted)] hover:bg-[var(--tile)] hover:text-[var(--ink)]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            <Link
              href="/cockpit"
              onClick={() => setMobileOpen(false)}
              className="mt-2 inline-flex items-center justify-center rounded-full bg-[var(--cta)] px-5 py-3 text-sm font-semibold text-[var(--cta-ink)]"
            >
              Launch Cockpit
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
