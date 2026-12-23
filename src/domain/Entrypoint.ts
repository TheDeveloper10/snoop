/** The ways outside input can reach the code. */
export const ENTRYPOINT_KINDS = [
  "http",
  "grpc",
  "graphql",
  "websocket",
  "cli",
  "message-consumer",
  "scheduled-job",
  "serverless",
  "database",
  "main",
  "other",
] as const;

export type EntrypointKind = (typeof ENTRYPOINT_KINDS)[number];

/** Who found the entrypoint: the deterministic language rules or the scout agent. */
export type EntrypointSource = "rules" | "llm";

/** Where an entrypoint is wired up when that is not where its code lives, e.g. the line `router.get("/users", listUsers)`. */
export interface EntrypointRegistration {
  file: string;
  line: number;
}

/** What a detector reports. The catalog turns candidates into entrypoints by giving them an id. */
export interface EntrypointCandidate {
  kind: EntrypointKind;
  /** Human-readable name, e.g. "GET /users/:id" or "UserRepository (database layer)". */
  name: string;
  /** Path of the file that holds the code that runs (the handler), not the place it is registered. */
  file: string;
  /** 1-based line where that code starts. */
  line: number;
  /** Function, method or class name, when known. */
  symbol: string | null;
  /** Set when the handler is registered in another place than where it is written. */
  registration: EntrypointRegistration | null;
  /** Extra facts in free text, e.g. why the scout agent thinks this is an entrypoint. */
  details: string | null;
  source: EntrypointSource;
}

/** A place where outside input enters the code. Each one is analyzed on its own. */
export interface Entrypoint extends EntrypointCandidate {
  /** Stable inside one run, e.g. "EP-007". */
  id: string;
  language: string;
}
