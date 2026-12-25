/** A range of the 1-10 severity scale with a name people know. */
export interface SeverityBand {
  label: string;
  /** Also the value the report's severity filter uses. */
  cssClass: string;
  from: number;
}

/** Highest band first. */
export const SEVERITY_BANDS: SeverityBand[] = [
  { label: "Critical", cssClass: "critical", from: 9 },
  { label: "High", cssClass: "high", from: 7 },
  { label: "Medium", cssClass: "medium", from: 5 },
  { label: "Low", cssClass: "low", from: 3 },
  { label: "Minimal", cssClass: "minimal", from: 1 },
];

export function bandOf(severity: number): SeverityBand {
  return SEVERITY_BANDS.find((band) => severity >= band.from) ?? SEVERITY_BANDS[SEVERITY_BANDS.length - 1];
}
