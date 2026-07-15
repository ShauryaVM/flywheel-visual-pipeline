import type { VisualConcept } from '../../schemas/concept.schema.js';
import type { ConceptGenerationOutput } from '../../schemas/concept.schema.js';
import { createStageLogger } from '../../observability/logger.js';

const log = createStageLogger('stage2:provenance');

const CHART_MODALITIES = new Set(['bar_chart', 'line_sparkline', 'pie_donut_chart']);

/**
 * Parse every numeric quantity out of the post text into a set of floats.
 * Commas are stripped ("16,000" -> 16000) and trailing unit glyphs (% x $ +)
 * are ignored so "13% more" and "24%" surface as 13 and 24.
 */
function extractPostNumbers(postText: string): number[] {
  const tokens = postText.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return tokens
    .map((t) => parseFloat(t.replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));
}

/**
 * Count how many chart values are traceable to a real number in the post.
 * A value is "traceable" if it (approximately) equals a number that appears
 * in the post text. Prevents fabricated statistics from being charted.
 */
export function countVerifiedChartValues(
  chartData: { label: string; value: number }[] | undefined,
  postText: string,
): number {
  if (!chartData?.length) return 0;
  const postNumbers = extractPostNumbers(postText);
  const matches = (v: number) =>
    postNumbers.some((n) => n === v || (n !== 0 && Math.abs(n - v) / Math.abs(n) < 0.02));
  return chartData.filter((d) => typeof d.value === 'number' && matches(d.value)).length;
}

function minPointsFor(modality: string): number {
  return modality === 'line_sparkline' ? 3 : 2;
}

/**
 * A chart concept is legitimate only if enough of its values are grounded in
 * the post. Otherwise the model fabricated data to justify a chart.
 */
export function chartHasProvenance(concept: VisualConcept, postText: string): boolean {
  if (!CHART_MODALITIES.has(concept.modality)) return true;
  const verified = countVerifiedChartValues(concept.chart_data, postText);
  return verified >= minPointsFor(concept.modality);
}

/**
 * Guard the selected concept against fabricated charts. If the chosen concept
 * is a chart whose data isn't grounded in the post, switch to the best
 * non-chart alternative (or downgrade it to a safe text modality). Mutates and
 * returns the same ConceptGenerationOutput.
 */
export function enforceChartProvenance(
  result: ConceptGenerationOutput,
  postText: string,
): ConceptGenerationOutput {
  const selected = result.concepts[result.selected];
  if (!selected || chartHasProvenance(selected, postText)) return result;

  const verified = countVerifiedChartValues(selected.chart_data, postText);
  log.warn(
    { modality: selected.modality, verified, values: selected.chart_data?.map((d) => d.value) },
    'Selected chart lacks provenance in the post; falling back to a non-chart modality',
  );

  // Prefer a sibling concept that is not a chart.
  const altIdx = result.concepts.findIndex(
    (c, i) => i !== result.selected && !CHART_MODALITIES.has(c.modality),
  );
  if (altIdx >= 0) {
    result.selected = altIdx;
    result.selection_reasoning =
      `Chart data could not be traced to the post (${verified} of ${selected.chart_data?.length ?? 0} values grounded); ` +
      `switched to non-chart concept "${result.concepts[altIdx]!.modality}". ` +
      result.selection_reasoning;
    return result;
  }

  // No non-chart sibling — downgrade the selected concept in place.
  const fallback = selected.data_points?.length ? 'stat_callout' : 'bold_statement_card';
  selected.modality = fallback as VisualConcept['modality'];
  selected.chart_data = undefined;
  result.selection_reasoning =
    `Chart data could not be traced to the post; downgraded to ${fallback}. ` +
    result.selection_reasoning;
  return result;
}
