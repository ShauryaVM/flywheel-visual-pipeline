import { createStageLogger } from '../../observability/logger.js';

const log = createStageLogger('stage3:preflight');

/**
 * Deterministic pre-flight pass applied to every rendered visual BEFORE export.
 *
 * This is the "one-shot quality floor": it fixes mechanical defects that the
 * vision judge reliably penalizes, without a model round-trip or a regeneration.
 * Everything here is a pure string transform — fast, safe, and idempotent.
 *
 * Current checks:
 *  - Em/en dashes: the brand voice forbids them, but models still slip them in.
 *    We normalize them in visible text (never inside <style>/attributes).
 *  - Overflow safety: long unbroken words or over-long headlines can spill past
 *    the 1200x630 canvas. We inject wrapping/containment rules for text blocks
 *    so text is never clipped or pushed off-canvas.
 */
export function applyPreflightFixes(html: string): { html: string; fixes: string[] } {
  const fixes: string[] = [];

  const dashed = sanitizeDashes(html);
  if (dashed !== html) {
    fixes.push('normalized em/en dashes in visible text');
    html = dashed;
  }

  const safetyCss = OVERFLOW_SAFETY_CSS;
  if (html.includes('</style>')) {
    html = html.replace('</style>', `${safetyCss}\n  </style>`);
    fixes.push('injected overflow-safety rules');
  }

  if (fixes.length) log.info({ fixes }, 'Pre-flight fixes applied');
  return { html, fixes };
}

/**
 * Replace em/en dashes with brand-safe punctuation in the document BODY only.
 * We split on <style>…</style> blocks so CSS values (which never contain these
 * glyphs anyway) are left untouched, and only transform markup/text.
 */
function sanitizeDashes(html: string): string {
  // Split on <style>…</style> (capture group keeps the delimiters), then
  // transform only the non-style segments so CSS is never touched.
  return html
    .split(/(<style[\s\S]*?<\/style>)/)
    .map((seg) =>
      seg.startsWith('<style')
        ? seg
        : seg
            .replace(/\s*[—–]\s*/g, ', ')
            .replace(/&mdash;|&ndash;/g, ', ')
            .replace(/ -- /g, ', '),
    )
    .join('');
}

const OVERFLOW_SAFETY_CSS = `
    /* pre-flight: prevent any text from clipping or overflowing the canvas */
    .headline, .statement, .quote-text, .subtext, .stat-label, .stat-value,
    .bar-label, .item-text, .stat-text-only, h1, p {
      overflow-wrap: break-word;
      word-break: normal;
      max-width: 100%;
    }`;
