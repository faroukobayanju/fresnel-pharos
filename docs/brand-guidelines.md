# Fresnel — Brand Guidelines

**Product:** Fresnel (`@pharos-flightcheck/sdk` · `@pharos-flightcheck/cli` · Web Cockpit)
**Network:** Pharos Atlantic Testnet (`688689` / `0xa8231`, Native Type `0x53` Sponsorship)
**Tagline:** *Every wei visible before a single sponsor slot burns.*

---

## 1. Brand Story & Metaphor

**Pharos** is named for the Lighthouse of Alexandria. **Fresnel** is the stepped concentric glass lens inside a lighthouse that gathers raw light into disciplined beams and reveals dark spectrums.

Fresnel does the exact same job for Pharos native sponsored transactions (Type `0x53`):
- **Before broadcast:** Filters out revert-prone calls, `payerData` identity spoofs, gas-cap lockups, and unactivated senders at 0 gas cost.
- **After broadcast:** Splits opaque on-chain receipts into exact sender-vs-sponsor wei attribution, filling the visibility blind spot in `atlantic.pharosscan.xyz`.

## 2. Brand Voice

- **Direct, empirical, builder-to-builder.** Lead with on-chain facts, wei deltas, and exact error remedies.
- **Zero hype, zero fabricated metrics.** If a registrant A/B/C proof has not run yet, label it `Awaiting A/B/C Pack` honestly.
- **No uppercase eyebrow kickers above headings.** Let strong display headlines carry their own weight.

## 3. Color System (Warm Editorial Precision — Light-First + Adaptive Dark)

Inspired by Ponzu's warm editorial craft, paired with Pharos lighthouse beacon gold:

| Token | Light Mode | Dark Mode | Role |
|---|---|---|---|
| `--ground` | `#FFFFFF` | `#0E0E0D` | Primary page canvas |
| `--tile` | `#F4F3EF` | `#161615` | Warm stone elevated surface / highlighted card |
| `--well` | `#FFFFFF` | `#1B1B1A` | Frosted nav pill, inputs, nested controls |
| `--field` | `#E4E1D9` | `#262523` | Recessed pill tracks & dividers |
| `--ink` | `#111110` | `#F4F3EF` | Primary headings & body text |
| `--muted` | `#5E5B54` | `#A9A59B` | Secondary copy & descriptions |
| `--faint` | `#807C73` | `#7A766E` | Metadata labels & footer headings |
| `--rule` | `#E8E6E0` | `#242321` | 1px hairline dividers |
| `--outline` | `#D3D0C8` | `#3F3D39` | Secondary pill button borders |
| `--beacon` | `#FFC81E` | `#FFC81E` | Signature Lighthouse Beacon Gold (accent, highlights, selection) |
| `--beacon-ink` | `#1A1301` | `#111110` | High-contrast ink on Beacon Gold |
| `--cta` | `#111110` | `#FFC81E` | Primary pill CTA fill |
| `--cta-ink` | `#FFFFFF` | `#111110` | Primary pill CTA text |
| `--code` | `#111110` | `#090908` | Technical calldata, CLI & Markdown surfaces |
| `--code-ink` | `#E8E6E0` | `#E8E6E0` | Monospace text inside code blocks |
| `--ok` | `#1F8A4C` | `#4CC27A` | `ALLOW` / `SPONSOR_PAID_SUCCESS` / `PASS` |
| `--warn` | `#B45309` | `#F59E0B` | `WARN` / `SPONSOR_REVERT_DRAIN` / Pending |
| `--block` | `#C93B2B` | `#F87171` | `BLOCK` / Spoof / Rejection |

## 4. Typography

- **Display:** `Space Grotesk` (or `Funnel Display` when loaded), weights `600`–`700`, roman only (zero italic headings), tracking `-0.035em` on hero headlines (`44px`–`72px`), `-0.025em` on section heads (`32px`–`48px`).
- **Body / UI:** Clean humanist/grotesk sans (`Inter` / system sans fallback), `14px`–`19px`, comfortable `1.55`–`1.65` line height, body measure `65–75ch`.
- **Technical Data & Code:** `JetBrains Mono` (`font-variant-numeric: tabular-nums`) exclusively for hex hashes, wei readouts, gas limits, block heights, selectors (`0x1e0cf379`), and CLI commands.

## 5. Logo Usage (`fresnel-mark.svg`)

- **Geometry:** Six precision radial Fresnel prism facets arranged symmetrically around a luminous central hexagonal/circular aperture (`viewBox="0 0 64 64"`), evoking both a stepped lighthouse optic and a 6-point beam shutter.
- **Signature Interaction:** Rotates smoothly `60deg` on hover (`0.6s cubic-bezier(0.2, 0.8, 0.2, 1)`).
- **Sizes & Variants:**
  - Navbar lockup: `28px` mark + lowercase `fresnel` wordmark (`22px`, weight `700`, tracking `-0.04em`).
  - Bottom CTA hero mark: `72px` in `--beacon` (`#FFC81E`).
  - Favicon (`icon.svg`): `16px`–`32px` clean high-contrast mark on rounded `#111110` tile with `#FFC81E` lens facets.
- **Clear Space:** Minimum padding equal to `25%` of mark width on all four sides. Never stretch, outline with thin hairlines, or add drop shadows.

## 6. Visual Imagery Direction

- **Warm Paper Halftone / Stipple Print:** Editorial monochrome charcoal (`#111110`) and beacon gold (`#FFC81E`) halftone dot illustrations blended natively over `#FFFFFF` paper (`mix-blend-mode: multiply` in light mode).
- **Zero Generic Web3 Clichés:** No neon purple/magenta gradients, no glowing wireframe cubes, no fake macOS browser traffic lights.
