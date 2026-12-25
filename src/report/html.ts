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

/** 155000 -> "2 min 35 s". The time is rounded first and split after, so it never reads "1 min 60 s". */
export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) return "less than 1 s";
  const tenths = Math.round(milliseconds / 100);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)} s`;
  const seconds = Math.round(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Small runs cost a fraction of a cent, so amounts under one dollar keep three decimals. */
export function formatCost(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.001) return "less than $0.001";
  // 0.9996 is "$1.00", not "$1.000".
  return `$${usd.toFixed(Math.round(usd * 1000) < 1000 ? 3 : 2)}`;
}
