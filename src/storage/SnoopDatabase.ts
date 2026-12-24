import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SCHEMA } from "./schema";

/** How long a write waits when another program (a database viewer, a query) holds the file, before it fails. */
const BUSY_TIMEOUT_MS = 30_000;

/** Opens the SQLite file (creating it and its tables when needed). */
export class SnoopDatabase {
  readonly connection: Database;

  constructor(readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.connection = new Database(path, { create: true });
    this.connection.exec("PRAGMA journal_mode = WAL;");
    // Without this, one "database is locked" answer ends a run that may have worked for an hour.
    this.connection.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    this.connection.exec(SCHEMA);
  }

  close(): void {
    this.connection.close();
  }
}

export function timestamp(): string {
  return new Date().toISOString();
}
