/**
 * Closed list of bug/vulnerability groups, sorted into families.
 *
 * The group is the last part of a finding's line-independent identifier, so it must be the same
 * word every time two agents describe the same flaw. A fixed list makes that possible.
 * The family is only for people: a summary by family stays short when a run has many groups.
 */
const GROUPS_BY_FAMILY = {
  "Injection": [
    "sql-injection",
    "nosql-injection",
    "command-injection",
    "code-injection",
    "template-injection",
    "other-injection",
  ],
  "Web": [
    "cross-site-scripting",
    "cross-site-request-forgery",
    "server-side-request-forgery",
    "open-redirect",
    "path-traversal",
    "unsafe-file-upload",
    "xml-external-entity",
    "unsafe-deserialization",
    "prototype-pollution",
  ],
  "Access control": [
    "missing-authentication",
    "broken-authentication",
    "missing-authorization",
    "privilege-escalation",
    "session-management",
    "mass-assignment",
  ],
  "Secrets and data": [
    "hardcoded-secret",
    "weak-cryptography",
    "insecure-randomness",
    "sensitive-data-exposure",
    "insecure-configuration",
  ],
  "Robustness": [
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
  ],
} as const;

export type FindingFamily = keyof typeof GROUPS_BY_FAMILY;

export const FINDING_FAMILIES = Object.keys(GROUPS_BY_FAMILY) as FindingFamily[];

export const FINDING_GROUPS = [
  ...GROUPS_BY_FAMILY["Injection"],
  ...GROUPS_BY_FAMILY["Web"],
  ...GROUPS_BY_FAMILY["Access control"],
  ...GROUPS_BY_FAMILY["Secrets and data"],
  ...GROUPS_BY_FAMILY["Robustness"],
] as const;

export type FindingGroup = (typeof FINDING_GROUPS)[number];

export function familyOf(group: FindingGroup): FindingFamily {
  const family = FINDING_FAMILIES.find((name) => (GROUPS_BY_FAMILY[name] as readonly FindingGroup[]).includes(group));
  // Every group is listed under a family above, so this only guards against a list that was edited wrongly.
  if (!family) throw new Error(`The finding group "${group}" belongs to no family.`);
  return family;
}
