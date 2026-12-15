'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Play,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { PHAROS_ATLANTIC, WILL_PAY_SELECTOR } from '@pharos-flightcheck/sdk';
import {
  ATTACK_PRESETS,
  DEFAULT_REFERENCE_SENDER,
  DEFAULT_UNACTIVATED_PROBE,
  type AttackPreset,
} from '@/data/verifiedRun';
import {
  buildPreflightRequestPayload,
  contextToEditableDraft,
  formatGroupedInteger,
  tryEncodeWillPayFromDraft,
  validatePolicyDraft,
  type EditablePaymentContextDraft,
  type EditablePolicyDraft,
  type GuardMode,
  type SerializedGuardVerdict,
} from '@/lib/cockpitClient';

export interface PreflightSimulatorProps {
  onVerdictUpdated?: (
    update: {
      presetName: string;
      boundary: string;
      verdict: SerializedGuardVerdict;
    } | null,
  ) => void;
}

function getQuotaRiskBadgeStyle(risk: SerializedGuardVerdict['estimatedQuotaRisk']) {
  switch (risk) {
    case 'NONE':
      return 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]';
    case 'SPONSOR_REVERT_DRAIN':
      return 'border-[var(--block-border)] bg-[var(--block-bg)] text-[var(--block)]';
    case 'GAS_LOCKUP':
      return 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]';
    case 'SENDER_REJECTION_FEE':
    default:
      return 'border-[var(--block-border)] bg-[var(--block-bg)] text-[var(--block)]';
  }
}

function describeBypassConsequence(
  verdict: SerializedGuardVerdict,
): { title: string; detail: string } {
  if (verdict.safeToBroadcast) {
    return {
      title: 'Bypass Mode Active — Control Context Safe',
      detail:
        'All 7 preflight checks passed. In both Guard ON and Guard OFF modes, this valid Account B control transaction proceeds cleanly.',
    };
  }

  switch (verdict.estimatedQuotaRisk) {
    case 'SPONSOR_REVERT_DRAIN':
      return {
        title: 'Guard OFF Consequence: On-Chain Sponsor Quota Drain',
        detail:
          'withSponsorGuard(mode: "bypass") forwards this transaction even though preflight detected an inner revert or unauthorized call. On Pharos Type 0x53, willPay(ctx) approves admission before target execution, so the sponsor vault still pays gasUsed * effectiveGasPrice on revert (quotaDrainedOnRevert = true).',
      };
    case 'GAS_LOCKUP':
      return {
        title: 'Guard OFF Consequence: Sponsor Pool Quota Lockup',
        detail:
          'Bypassing the gas-sizing guard lets an inflated ctx.gasLimit reserve excess sponsor quota across admission and execution, starving legitimate users.',
      };
    case 'SENDER_REJECTION_FEE':
    default:
      return {
        title: 'Guard OFF Consequence: Rejection / Sender-Paid Failure',
        detail:
          'Bypassing preflight sends an unactivated sender, mismatched chainId, or declined context to the RPC node, risking pre-inclusion rejection or direct sender fee loss.',
      };
  }
}

export function PreflightSimulator({
  onVerdictUpdated,
}: PreflightSimulatorProps) {
  const initialPreset = ATTACK_PRESETS[0]!;
  const initialState = contextToEditableDraft(
    initialPreset.sponsor,
    initialPreset.ctx,
    initialPreset.policy,
  );

  const [guardMode, setGuardMode] = useState<GuardMode>('enforce');
  const [selectedPresetId, setSelectedPresetId] = useState<AttackPreset['id'] | 'custom'>(
    initialPreset.id,
  );
  const [draft, setDraft] = useState<EditablePaymentContextDraft>(
    initialState.draft,
  );
  const [policyDraft, setPolicyDraft] = useState<EditablePolicyDraft>(
    initialState.policyDraft,
  );
  const [showPolicyPanel, setShowPolicyPanel] = useState(false);

  const [verdict, setVerdict] = useState<SerializedGuardVerdict | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeContextMeta, setActiveContextMeta] = useState({
    name: initialPreset.name,
    boundary: initialPreset.boundary,
  });

  const abortRef = useRef<AbortController | null>(null);

  const encodedPreview = useMemo(
    () => tryEncodeWillPayFromDraft(draft),
    [draft],
  );
  const policyValidation = useMemo(
    () => validatePolicyDraft(policyDraft),
    [policyDraft],
  );

  const runSimulation = useCallback(
    async (
      nextDraft: EditablePaymentContextDraft,
      nextPolicy: EditablePolicyDraft,
      meta: { name: string; boundary: string },
    ) => {
      const policyCheck = validatePolicyDraft(nextPolicy);
      if (!policyCheck.ok) {
        abortRef.current?.abort();
        abortRef.current = null;
        setLoading(false);
        setVerdict(null);
        onVerdictUpdated?.(null);
        setActiveContextMeta(meta);
        setError(policyCheck.error);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setError(null);
      setActiveContextMeta(meta);

      try {
        const payload = buildPreflightRequestPayload(nextDraft, nextPolicy);
        const res = await fetch('/api/preflight', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const data = (await res.json()) as
          | SerializedGuardVerdict
          | { error?: string };

        if (abortRef.current !== controller || controller.signal.aborted) {
          return;
        }

        if (!res.ok) {
          throw new Error(
            (data as { error?: string }).error ??
              `Preflight API failed with HTTP ${res.status}`,
          );
        }

        const parsed = data as SerializedGuardVerdict;
        setVerdict(parsed);
        setActiveContextMeta(meta);
        onVerdictUpdated?.({
          presetName: meta.name,
          boundary: meta.boundary,
          verdict: parsed,
        });
      } catch (err) {
        if (
          (err as { name?: string }).name === 'AbortError' ||
          abortRef.current !== controller ||
          controller.signal.aborted
        ) {
          return;
        }
        setVerdict(null);
        onVerdictUpdated?.(null);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to run preflight simulation against Atlantic RPC.',
        );
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [onVerdictUpdated],
  );

  useEffect(() => {
    void runSimulation(initialState.draft, initialState.policyDraft, {
      name: initialPreset.name,
      boundary: initialPreset.boundary,
    });
    return () => abortRef.current?.abort();
    // Initial live mount check only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectPreset = (preset: AttackPreset) => {
    const next = contextToEditableDraft(preset.sponsor, preset.ctx, preset.policy);
    setSelectedPresetId(preset.id);
    setDraft(next.draft);
    setPolicyDraft(next.policyDraft);
    void runSimulation(next.draft, next.policyDraft, {
      name: preset.name,
      boundary: preset.boundary,
    });
  };

  const updateDraftField = (
    key: keyof EditablePaymentContextDraft,
    value: string,
  ) => {
    setSelectedPresetId('custom');
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const activePreset = ATTACK_PRESETS.find((p) => p.id === selectedPresetId);
  const callSelector =
    draft.callData.trim().length >= 10
      ? draft.callData.trim().slice(0, 10)
      : '—';
  const bypassConsequence = verdict ? describeBypassConsequence(verdict) : null;

  return (
    <section
      id="preflight"
      aria-labelledby="preflight-heading"
      className="telemetry-panel scroll-mt-24 p-5 sm:p-8"
    >
      {/* Header Row (no uppercase eyebrow above h2) */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--rule)] pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2
              id="preflight-heading"
              className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)] sm:text-[28px]"
            >
              Preflight Simulator &amp; 8-Field PaymentContext Inspector
            </h2>
            <span className="telemetry-mono rounded-full bg-[var(--tile)] px-3 py-1 text-xs font-medium text-[var(--muted)]">
              willPay {WILL_PAY_SELECTOR}
            </span>
          </div>
          <p className="mt-2 max-w-[68ch] text-sm leading-relaxed text-[var(--muted)]">
            Simulate sponsor admission (<code className="telemetry-mono text-[var(--ink)]">willPay(ctx)</code>) and inner call execution against live Atlantic state before signing or broadcasting.
          </p>
        </div>

        {/* Guard ON vs Guard OFF Split Switch */}
        <div className="flex flex-col items-start sm:items-end gap-1.5 w-full sm:w-auto min-w-0">
          <span className="telemetry-mono text-xs text-[var(--muted)]">
            withSponsorGuard mode
          </span>
          <div
            role="group"
            aria-label="Preflight Guard Enforcement Switch"
            className="grid grid-cols-2 w-full sm:inline-flex sm:w-auto rounded-full border border-[var(--outline)] bg-[var(--tile)] p-1"
          >
            <button
              type="button"
              aria-pressed={guardMode === 'enforce'}
              onClick={() => setGuardMode('enforce')}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer min-w-0 text-center ${
                guardMode === 'enforce'
                  ? 'bg-[var(--ok)] text-white'
                  : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
              }`}
            >
              <Shield size={13} className="shrink-0" aria-hidden="true" />
              <span>Guard ON (Enforce)</span>
            </button>
            <button
              type="button"
              aria-pressed={guardMode === 'bypass'}
              onClick={() => setGuardMode('bypass')}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer min-w-0 text-center ${
                guardMode === 'bypass'
                  ? 'bg-[var(--block)] text-white'
                  : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
              }`}
            >
              <ShieldAlert size={13} className="shrink-0" aria-hidden="true" />
              <span>Guard OFF (Bypass)</span>
            </button>
          </div>
        </div>
      </div>

      {/* 1-Click Attack & Boundary Preset Chips */}
      <div className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink)]">
            Attack &amp; boundary presets (1-click live run)
          </span>
          <button
            type="button"
            onClick={() => setShowPolicyPanel((prev) => !prev)}
            aria-expanded={showPolicyPanel}
            className="fc-btn fc-btn-chip"
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>{showPolicyPanel ? 'Hide Policy' : 'Policy Rules'}</span>
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-2">
          {ATTACK_PRESETS.map((preset) => {
            const isSelected = selectedPresetId === preset.id;
            const isAllowPreset = preset.expectedVerdict === 'ALLOW';
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleSelectPreset(preset)}
                className={`fc-btn fc-btn-chip ${
                  isSelected
                    ? isAllowPreset
                      ? '!border-[var(--ok)] !bg-[var(--ok-bg)] !text-[var(--ok)]'
                      : '!border-[var(--beacon)] !bg-[var(--beacon)] !text-[var(--beacon-ink)]'
                    : ''
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    isAllowPreset ? 'bg-[var(--ok)]' : 'bg-[var(--block)]'
                  }`}
                  aria-hidden="true"
                />
                <span>{preset.name}</span>
              </button>
            );
          })}
        </div>

        {activePreset && (
          <p className="mt-2.5 max-w-[75ch] text-xs leading-relaxed text-[var(--muted)]">
            <span className="telemetry-mono font-semibold text-[var(--ink)]">
              [{activePreset.boundary}]
            </span>{' '}
            {activePreset.description}
          </p>
        )}
      </div>

      {/* Optional Policy Controls Drawer */}
      {showPolicyPanel && (
        <div className="mt-4 telemetry-subpanel p-4">
          <div className="text-xs font-semibold text-[var(--ink)]">
            GuardPolicy overrides
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.requireActivatedSender}
                onChange={(e) =>
                  setPolicyDraft((p) => ({
                    ...p,
                    requireActivatedSender: e.target.checked,
                  }))
                }
                className="h-4 w-4 accent-[var(--ink)]"
              />
              <span className="telemetry-mono">requireActivatedSender</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.allowNonZeroValue}
                onChange={(e) =>
                  setPolicyDraft((p) => ({
                    ...p,
                    allowNonZeroValue: e.target.checked,
                  }))
                }
                className="h-4 w-4 accent-[var(--ink)]"
              />
              <span className="telemetry-mono">allowNonZeroValue</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.allowUnverifiedPayerData}
                onChange={(e) =>
                  setPolicyDraft((p) => ({
                    ...p,
                    allowUnverifiedPayerData: e.target.checked,
                  }))
                }
                className="h-4 w-4 accent-[var(--ink)]"
              />
              <span className="telemetry-mono">allowUnverifiedPayerData</span>
            </label>

            <div>
              <label
                htmlFor="policy-max-gas"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                maxGasLimit
              </label>
              <input
                id="policy-max-gas"
                type="text"
                value={policyDraft.maxGasLimit}
                aria-invalid={!/^\d+$/.test(policyDraft.maxGasLimit.trim())}
                onChange={(e) =>
                  setPolicyDraft((p) => ({ ...p, maxGasLimit: e.target.value }))
                }
                className="fc-input"
              />
            </div>

            <div>
              <label
                htmlFor="policy-gas-ratio"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                maxGasInflationRatio
              </label>
              <input
                id="policy-gas-ratio"
                type="text"
                value={policyDraft.maxGasInflationRatio}
                aria-invalid={
                  !policyDraft.maxGasInflationRatio.trim() ||
                  !Number.isFinite(Number(policyDraft.maxGasInflationRatio)) ||
                  Number(policyDraft.maxGasInflationRatio) <= 0
                }
                onChange={(e) =>
                  setPolicyDraft((p) => ({
                    ...p,
                    maxGasInflationRatio: e.target.value,
                  }))
                }
                className="fc-input"
              />
            </div>
          </div>
          {!policyValidation.ok && (
            <p
              role="alert"
              className="mt-2 telemetry-mono text-xs text-[var(--block)]"
            >
              {policyValidation.error}
            </p>
          )}
        </div>
      )}

      {/* Main Split Workspace: Left Editable 8-Field PaymentContext, Right Live 7-Check Rail */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        {/* Left Column: 8-Field PaymentContext Editor */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSimulation(draft, policyDraft, {
              name:
                activePreset?.name ?? `Custom (${draft.callData.slice(0, 10)})`,
              boundary: activePreset?.boundary ?? 'Custom Context',
            });
          }}
          className="telemetry-subpanel p-5 flex flex-col gap-4 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
            <span className="text-xs font-semibold text-[var(--ink)]">
              8-Field PaymentContext &amp; Sponsor Target
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  updateDraftField(
                    'sponsor',
                    PHAROS_ATLANTIC.contracts.challengeSponsor,
                  )
                }
                className={`fc-btn fc-btn-chip ${
                  draft.sponsor.trim().toLowerCase() ===
                  PHAROS_ATLANTIC.contracts.challengeSponsor.toLowerCase()
                    ? '!border-[var(--beacon)] !bg-[var(--beacon)] !text-[var(--beacon-ink)]'
                    : ''
                }`}
              >
                ChallengeSponsor
              </button>
              <button
                type="button"
                onClick={() =>
                  updateDraftField(
                    'sponsor',
                    PHAROS_ATLANTIC.contracts.targetedSponsor,
                  )
                }
                className={`fc-btn fc-btn-chip ${
                  draft.sponsor.trim().toLowerCase() ===
                  PHAROS_ATLANTIC.contracts.targetedSponsor.toLowerCase()
                    ? '!border-[var(--beacon)] !bg-[var(--beacon)] !text-[var(--beacon-ink)]'
                    : ''
                }`}
              >
                TargetedSponsor
              </button>
              <button
                type="button"
                onClick={() =>
                  updateDraftField(
                    'sponsor',
                    PHAROS_ATLANTIC.contracts.faucetSponsor,
                  )
                }
                className={`fc-btn fc-btn-chip ${
                  draft.sponsor.trim().toLowerCase() ===
                  PHAROS_ATLANTIC.contracts.faucetSponsor.toLowerCase()
                    ? '!border-[var(--beacon)] !bg-[var(--beacon)] !text-[var(--beacon-ink)]'
                    : ''
                }`}
              >
                FaucetSponsor
              </button>
            </div>
          </div>

          {/* Sponsor + Sender */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ctx-sponsor"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                sponsor (Admission Contract)
              </label>
              <input
                id="ctx-sponsor"
                type="text"
                value={draft.sponsor}
                onChange={(e) => updateDraftField('sponsor', e.target.value)}
                className="fc-input"
                spellCheck={false}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="ctx-sender"
                  className="telemetry-mono text-[11px] text-[var(--muted)]"
                >
                  2. ctx.sender
                </label>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateDraftField('sender', DEFAULT_REFERENCE_SENDER)
                    }
                    className="telemetry-mono text-[11px] font-semibold text-[var(--ok)] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Ref B
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraftField('sender', DEFAULT_UNACTIVATED_PROBE)
                    }
                    className="telemetry-mono text-[11px] font-semibold text-[var(--warn)] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Unactivated C
                  </button>
                </div>
              </div>
              <input
                id="ctx-sender"
                type="text"
                value={draft.sender}
                onChange={(e) => updateDraftField('sender', e.target.value)}
                className="fc-input"
                spellCheck={false}
              />
            </div>
          </div>

          {/* Numeric PaymentContext Fields: 1, 3, 4, 5, 6 */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div>
              <label
                htmlFor="ctx-chainId"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                1. chainId
              </label>
              <input
                id="ctx-chainId"
                type="text"
                value={draft.chainId}
                onChange={(e) => updateDraftField('chainId', e.target.value)}
                className="fc-input"
              />
            </div>
            <div>
              <label
                htmlFor="ctx-nonce"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                3. nonce
              </label>
              <input
                id="ctx-nonce"
                type="text"
                value={draft.nonce}
                onChange={(e) => updateDraftField('nonce', e.target.value)}
                className="fc-input"
              />
            </div>
            <div>
              <label
                htmlFor="ctx-gasLimit"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                4. gasLimit
              </label>
              <input
                id="ctx-gasLimit"
                type="text"
                value={draft.gasLimit}
                onChange={(e) => updateDraftField('gasLimit', e.target.value)}
                className="fc-input"
              />
            </div>
            <div>
              <label
                htmlFor="ctx-maxFee"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                5. maxFeePerGas
              </label>
              <input
                id="ctx-maxFee"
                type="text"
                value={draft.maxFeePerGas}
                onChange={(e) =>
                  updateDraftField('maxFeePerGas', e.target.value)
                }
                className="fc-input"
              />
            </div>
            <div>
              <label
                htmlFor="ctx-maxPriority"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                6. maxPriorityFee
              </label>
              <input
                id="ctx-maxPriority"
                type="text"
                value={draft.maxPriorityFeePerGas}
                onChange={(e) =>
                  updateDraftField('maxPriorityFeePerGas', e.target.value)
                }
                className="fc-input"
              />
            </div>
          </div>

          {/* 7. calls[0] */}
          <div className="border-t border-[var(--rule)] pt-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="telemetry-mono text-[11px] font-semibold text-[var(--ink)]">
                7. ctx.calls[0] (SponsorCall Tuple)
              </span>
              <span className="telemetry-mono rounded-full bg-[var(--well)] px-2.5 py-0.5 text-[11px] text-[var(--muted)]">
                selector: {callSelector}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <div>
                <label
                  htmlFor="ctx-call-to"
                  className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
                >
                  calls[0].to
                </label>
                <input
                  id="ctx-call-to"
                  type="text"
                  value={draft.callTo}
                  onChange={(e) => updateDraftField('callTo', e.target.value)}
                  className="fc-input"
                  spellCheck={false}
                />
              </div>
              <div>
                <label
                  htmlFor="ctx-call-value"
                  className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
                >
                  calls[0].value (wei)
                </label>
                <input
                  id="ctx-call-value"
                  type="text"
                  value={draft.callValue}
                  onChange={(e) => updateDraftField('callValue', e.target.value)}
                  className="fc-input"
                />
              </div>
            </div>
            <div className="mt-3">
              <label
                htmlFor="ctx-call-data"
                className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
              >
                calls[0].data (hex)
              </label>
              <input
                id="ctx-call-data"
                type="text"
                value={draft.callData}
                onChange={(e) => updateDraftField('callData', e.target.value)}
                className="fc-input"
                spellCheck={false}
              />
            </div>
          </div>

          {/* 8. payerData */}
          <div>
            <label
              htmlFor="ctx-payer-data"
              className="block telemetry-mono text-[11px] text-[var(--muted)] mb-1"
            >
              8. ctx.payerData (Sponsor Authorization / Identity Bytes)
            </label>
            <input
              id="ctx-payer-data"
              type="text"
              value={draft.payerData}
              onChange={(e) => updateDraftField('payerData', e.target.value)}
              className="fc-input"
              spellCheck={false}
            />
          </div>

          {/* ABI-Encoded willPay(PaymentContext) Calldata Preview (Obsidian Code Surface) */}
          <div className="telemetry-code-surface p-3.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#A9A59B]">
              <span>
                ABI-encoded willPay(ctx) calldata ({WILL_PAY_SELECTOR})
              </span>
              <span>
                {encodedPreview.ok
                  ? `${(encodedPreview.calldata.length - 2) / 2} bytes`
                  : 'invalid input'}
              </span>
            </div>
            <div className="mt-1.5 text-[11px] leading-relaxed text-[var(--code-ink)] break-all">
              {encodedPreview.ok ? encodedPreview.calldata : encodedPreview.error}
            </div>
          </div>

          {/* Submit Row + Stable Error Helper Slot */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div
              className="min-h-[1.25rem] flex-1 telemetry-mono text-xs text-[var(--block)] telemetry-wrap-safe"
              role="status"
            >
              {error ?? ''}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="fc-btn fc-btn-primary"
            >
              <Play size={14} aria-hidden="true" />
              <span>{loading ? 'Simulating RPC...' : 'Run Live Preflight'}</span>
            </button>
          </div>
        </form>

        {/* Right Column: Verdict & 7-Check Telemetry Rail */}
        <div className="flex flex-col gap-4 min-w-0">
          {/* Verdict Summary Panel */}
          <div className="telemetry-subpanel p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] pb-3.5">
              <div>
                <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                  {activeContextMeta.boundary}
                </div>
                <div className="mt-0.5 font-display text-lg font-semibold text-[var(--ink)]">
                  {activeContextMeta.name}
                </div>
              </div>

              {verdict ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`telemetry-mono rounded-full px-3 py-1 text-xs font-semibold border ${
                      verdict.verdict === 'ALLOW'
                        ? 'border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]'
                        : verdict.verdict === 'WARN'
                          ? 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]'
                          : 'border-[var(--block-border)] bg-[var(--block-bg)] text-[var(--block)]'
                    }`}
                  >
                    VERDICT: {verdict.verdict}
                  </span>
                  <span
                    className={`telemetry-mono rounded-full px-3 py-1 text-xs font-semibold border ${getQuotaRiskBadgeStyle(verdict.estimatedQuotaRisk)}`}
                  >
                    RISK: {verdict.estimatedQuotaRisk}
                  </span>
                </div>
              ) : (
                <span className="telemetry-mono text-xs text-[var(--muted)]">
                  {loading ? 'Simulating...' : 'Ready'}
                </span>
              )}
            </div>

            {verdict ? (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-4 border-b border-[var(--rule)] pb-3.5 sm:grid-cols-3">
                  <div>
                    <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                      safeToBroadcast
                    </div>
                    <div
                      className={`telemetry-mono mt-0.5 text-sm font-semibold ${
                        verdict.safeToBroadcast ? 'text-[var(--ok)]' : 'text-[var(--block)]'
                      }`}
                    >
                      {String(verdict.safeToBroadcast)}
                    </div>
                  </div>

                  <div>
                    <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                      eth_estimateGas
                    </div>
                    <div className="telemetry-mono mt-0.5 text-sm font-semibold text-[var(--ink)]">
                      {verdict.estimatedGas !== undefined
                        ? formatGroupedInteger(verdict.estimatedGas)
                        : 'revert / n/a'}
                    </div>
                  </div>

                  <div className="col-span-2 sm:col-span-1">
                    <div className="telemetry-mono text-[11px] text-[var(--muted)]">
                      Guard Action
                    </div>
                    <div className="telemetry-mono mt-0.5 text-sm font-semibold text-[var(--ink)]">
                      {guardMode === 'enforce'
                        ? verdict.safeToBroadcast
                          ? 'PASS (BROADCAST)'
                          : 'BLOCKED (0 GAS)'
                        : 'BYPASSED (UNGUARDED)'}
                    </div>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[var(--muted)] telemetry-wrap-safe">
                  {verdict.summary}
                </p>

                {/* Guard OFF Consequence Callout */}
                {guardMode === 'bypass' && bypassConsequence && (
                  <div
                    role="alert"
                    className={`rounded-2xl border p-3.5 text-xs ${
                      verdict.safeToBroadcast
                        ? 'border-[var(--ok-border)] bg-[var(--ok-bg)]'
                        : 'border-[var(--block-border)] bg-[var(--block-bg)]'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        size={15}
                        className={`mt-0.5 shrink-0 ${
                          verdict.safeToBroadcast
                            ? 'text-[var(--ok)]'
                            : 'text-[var(--block)]'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--ink)]">
                          {bypassConsequence.title}
                        </div>
                        <p className="mt-1 text-[var(--muted)] leading-relaxed">
                          {bypassConsequence.detail}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-3 py-6 text-center telemetry-mono text-xs text-[var(--muted)]">
                {loading
                  ? 'Executing parallel willPay(ctx) + target eth_call on Pharos Atlantic...'
                  : 'Select a preset or click Run Live Preflight.'}
              </div>
            )}
          </div>

          {/* 7-Check Pass/Fail Telemetry Rail */}
          <div className="rounded-2xl border border-[var(--rule)] bg-[var(--ground)] p-5 flex-1">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--rule)] pb-3">
              <span className="text-xs font-semibold text-[var(--ink)]">
                7-Check Preflight Telemetry Rail
              </span>
              {verdict && (
                <span className="telemetry-mono rounded-full bg-[var(--tile)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]">
                  {verdict.checks.filter((c) => c.passed).length}/
                  {verdict.checks.length} passed
                </span>
              )}
            </div>

            <div className="mt-2 divide-y divide-[var(--rule)]">
              {(verdict?.checks ?? []).map((check, idx) => {
                const badgeColor =
                  check.severity === 'PASS'
                    ? 'text-[var(--ok)] border-[var(--ok-border)] bg-[var(--ok-bg)]'
                    : check.severity === 'WARN'
                      ? 'text-[var(--warn)] border-[var(--warn-border)] bg-[var(--warn-bg)]'
                      : 'text-[var(--block)] border-[var(--block-border)] bg-[var(--block-bg)]';

                return (
                  <div key={check.id} className="py-3 first:pt-1.5 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {check.severity === 'PASS' ? (
                          <CheckCircle2
                            size={14}
                            className="shrink-0 text-[var(--ok)]"
                            aria-hidden="true"
                          />
                        ) : check.severity === 'WARN' ? (
                          <AlertTriangle
                            size={14}
                            className="shrink-0 text-[var(--warn)]"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertOctagon
                            size={14}
                            className="shrink-0 text-[var(--block)]"
                            aria-hidden="true"
                          />
                        )}
                        <span className="telemetry-mono text-xs font-semibold text-[var(--ink)]">
                          {idx + 1}. {check.name}
                        </span>
                      </div>
                      <span
                        className={`telemetry-mono rounded-full px-2 py-0.5 text-[10px] font-semibold border ${badgeColor}`}
                      >
                        {check.severity}
                      </span>
                    </div>

                    <p className="mt-1 pl-5 text-xs text-[var(--muted)] telemetry-wrap-safe">
                      {check.message}
                    </p>

                    {check.remediation && (
                      <p className="mt-1 pl-5 telemetry-mono text-[11px] font-medium text-[var(--warn)] telemetry-wrap-safe">
                        Remediation: {check.remediation}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
