/**
 * Closed list of bug/vulnerability groups.
 *
 * The group is the last part of a finding's line-independent identifier, so it must be the same
 * word every time two agents describe the same flaw. A fixed list makes that possible.
 */
export const FINDING_GROUPS = [
  // Injection
  "sql-injection",
  "nosql-injection",
  "command-injection",
  "code-injection",
  "template-injection",
  "other-injection",
  // Web
  "cross-site-scripting",
  "cross-site-request-forgery",
  "server-side-request-forgery",
  "open-redirect",
  "path-traversal",
  "unsafe-file-upload",
  "xml-external-entity",
  "unsafe-deserialization",
  "prototype-pollution",
  // Access control
  "missing-authentication",
  "broken-authentication",
  "missing-authorization",
  "privilege-escalation",
  "session-management",
  "mass-assignment",
  // Secrets, crypto and data
  "hardcoded-secret",
  "weak-cryptography",
  "insecure-randomness",
  "sensitive-data-exposure",
  "insecure-configuration",
  // Robustness
  "input-validation",
  "denial-of-service",
  "memory-safety",
  "integer-overflow",
  "race-condition",
  "null-dereference",
  "resource-leak",
  "error-handling",
  "data-integrity",
  "logic-error",
  "other",
] as const;

export type FindingGroup = (typeof FINDING_GROUPS)[number];

/**
 * Groups that agents use for one and the same flaw. One agent calls a route without a role check
 * "missing-authentication", the next one "missing-authorization"; a wrong query is a "logic-error"
 * for one and a "data-integrity" problem for the other.
 */
const RELATED_GROUPS: FindingGroup[][] = [
  ["missing-authentication", "broken-authentication", "missing-authorization", "privilege-escalation"],
  ["weak-cryptography", "insecure-randomness"],
  ["logic-error", "data-integrity"],
];

/** True for two different groups that can name the same flaw. */
export function areRelatedGroups(first: FindingGroup, second: FindingGroup): boolean {
  return RELATED_GROUPS.some((related) => related.includes(first) && related.includes(second));
}
