import type { Finding } from "../../src/domain/Finding";

/** A valid finding; pass only the fields a test cares about. */
export function findingWith(overrides: Partial<Omit<Finding, "location">> & { location?: Partial<Finding["location"]> } = {}): Finding {
  const { location, ...rest } = overrides;
  return {
    title: "SQL injection in order search",
    kind: "vulnerability",
    group: "sql-injection",
    severity: 8,
    description: "The status value is put into the SQL text.",
    exploitation: "Send status=' OR '1'='1.",
    evidence: "status is concatenated into the query string.",
    recommendation: "Use a query parameter.",
    ...rest,
    location: {
      file: "go-orders/internal/store/order_store.go",
      namespace: "store",
      className: "OrderStore",
      method: "FindByOwnerAndStatus",
      startLine: 20,
      endLine: 21,
      ...location,
    },
  };
}
