/** Small helpers for writing the text and the markup of the report. */

/** Model output and file names end up in the page, so every value is escaped. */
export function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatCount(count)} ${count === 1 ? singular : pluralForm}`;
}

/** 411163 -> "411,163". */
export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** 155000 -> "2 min 35 s". */
export function formatDuration(milliseconds: number): string {
  const seconds = milliseconds / 1000;
  if (seconds < 1) return "less than 1 s";
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${Math.round(seconds % 60)} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Small runs cost a fraction of a cent, so amounts under one dollar keep three decimals. */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.001) return "less than $0.001";
  return `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}
