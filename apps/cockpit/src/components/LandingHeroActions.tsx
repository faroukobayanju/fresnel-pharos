'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Copy } from 'lucide-react';

const CLI_VERIFY_CMD = 'pnpm cli verify --dry-run';

/**
 * Ponzu-style split charcoal pill CTA: primary route on the left, copyable CLI command on the right.
 */
export function LandingHeroSplitCta() {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(CLI_VERIFY_CMD);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  return (
    <div className="inline-flex max-w-full flex-col sm:flex-row items-stretch sm:items-center rounded-2xl sm:rounded-full bg-[var(--cta)] text-[var(--cta-ink)] shadow-sm">
      <Link
        href="/cockpit"
        className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white hover:opacity-90 transition-opacity rounded-t-2xl sm:rounded-t-none sm:rounded-l-full whitespace-nowrap"
      >
        <span>Launch Live Cockpit</span>
        <ArrowRight size={15} aria-hidden="true" />
      </Link>
      <span
        className="hidden sm:block h-5 w-px bg-white/20 shrink-0"
        aria-hidden="true"
      />
      <button
        type="button"
        onClick={() => {
          void handleCopy();
        }}
        aria-label={`Copy ${CLI_VERIFY_CMD}`}
        className="inline-flex items-center justify-center gap-2 border-t border-white/15 sm:border-t-0 px-4 sm:pr-5 py-2.5 sm:py-3 telemetry-mono text-xs sm:text-[13px] text-[#E8E6E0] hover:text-white transition-colors cursor-pointer rounded-b-2xl sm:rounded-b-none sm:rounded-r-full"
      >
        <span className="truncate">{CLI_VERIFY_CMD}</span>
        {copied ? (
          <span className="inline-flex items-center gap-1 text-[var(--beacon)] font-semibold shrink-0">
            <Check size={13} aria-hidden="true" />
            <span>Copied</span>
          </span>
        ) : (
          <Copy size={13} className="shrink-0 opacity-80" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
