import { z } from "zod";
import { FINDING_GROUPS } from "./FindingGroup";

export const MIN_SEVERITY = 1;
export const MAX_SEVERITY = 10;

/** Models sometimes answer 7.5 or 11; the scale is whole numbers from 1 to 10. */
export function normalizeSeverity(value: number): number {
  if (!Number.isFinite(value)) return MIN_SEVERITY;
  return Math.min(MAX_SEVERITY, Math.max(MIN_SEVERITY, Math.round(value)));
}

export const findingLocationSchema = z.object({
  file: z.string().describe("Path of the file that contains the faulty code, exactly as written in its <file path=...> tag."),
  namespace: z.string().describe("Package, module or namespace that contains the faulty code."),
  className: z
    .string()
    .nullable()
    .describe("Class, struct or type that contains the faulty code. null when there is none."),
  method: z
    .string()
    .nullable()
    .describe("Name of the function or method that contains the faulty code, without parameters. null when there is none."),
  startLine: z.number().nullable().describe("First line of the faulty code, or null when unknown."),
  endLine: z.number().nullable().describe("Last line of the faulty code, or null when unknown."),
});

/** One bug or vulnerability, in the shape every agent reads and writes. */
export const findingSchema = z.object({
  title: z.string().describe("Short name of the problem, at most 12 words."),
  kind: z.enum(["bug", "vulnerability"]).describe('"vulnerability" when an attacker can abuse it, "bug" when the code is simply wrong.'),
  group: z.enum(FINDING_GROUPS).describe("The group that fits best."),
  severity: z.number().describe("Whole number from 1 (low) to 10 (critical)."),
  location: findingLocationSchema,
  description: z.string().describe("What is wrong, in 1-4 short sentences."),
  exploitation: z.string().describe("Brief, concrete steps: how an attacker exploits it, or which input triggers the bug."),
  evidence: z.string().describe("The facts in the code that prove it: which input reaches which statement."),
  recommendation: z.string().describe("How to fix it, in 1-3 short sentences."),
});

export type FindingLocation = z.infer<typeof findingLocationSchema>;
export type Finding = z.infer<typeof findingSchema>;

/** A finding reported by the analyzer for one entrypoint. */
export interface CandidateFinding {
  /** Unique inside one run, e.g. "EP-007/F2". */
  id: string;
  entrypointId: string;
  finding: Finding;
}

/** The single survivor of all candidates that describe the same flaw. */
export interface MergedFinding {
  /** namespace/class/method/group of the surviving candidate, see FindingIdentifier. */
  identity: string;
  finding: Finding;
  /** Entrypoints from which the flaw was found. The first one produced the surviving finding. */
  entrypointIds: string[];
  /** Ids of every candidate that was folded into this one, the survivor first. */
  candidateIds: string[];
}

export type Confidence = "high" | "medium" | "low";

/** A finding that goes into the report. */
export interface VerifiedFinding {
  identity: string;
  finding: Finding;
  entrypointIds: string[];
  /** "unverified" means the verifier agent failed, so the finding is reported with a warning. */
  status: "confirmed" | "unverified";
  confidence: Confidence | null;
  /** Why the verifier decided this way. */
  verifierNote: string;
}

/** A finding an agent decided to drop, kept so the decision can be audited. */
export interface RejectedFinding {
  id: string;
  finding: Finding;
  reason: string;
}
