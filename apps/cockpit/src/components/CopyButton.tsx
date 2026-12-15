'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  ariaLabel?: string;
  className?: string;
  variant?: 'pill' | 'dark' | 'inline';
}

/**
 * Shared clipboard button with transient Copied state and reduced-noise fallback.
 */
export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  ariaLabel,
  className = '',
  variant = 'pill',
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted browser contexts
    }
  };

  const baseClass =
    variant === 'dark'
      ? 'inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-[#E8E6E0] hover:bg-white/20 hover:text-white transition-colors cursor-pointer'
      : variant === 'inline'
        ? 'inline-flex items-center gap-1.5 rounded-full border border-[var(--rule)] bg-[var(--well)] px-2.5 py-1 text-xs font-medium text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] transition-colors cursor-pointer'
        : 'fc-btn fc-btn-chip shrink-0';

  return (
    <button
      type="button"
      onClick={() => {
        void handleCopy();
      }}
      aria-label={ariaLabel ?? `Copy ${label}`}
      className={`${baseClass} ${className}`.trim()}
    >
      {copied ? (
        <>
          <Check
            size={13}
            className={variant === 'dark' ? 'text-[var(--beacon)]' : 'text-[var(--ok)]'}
            aria-hidden="true"
          />
          <span>{copiedLabel}</span>
        </>
      ) : (
        <>
          <Copy size={13} aria-hidden="true" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
