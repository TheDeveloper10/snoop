import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SCHEMA } from "./schema";

/** Opens the SQLite file (creating it and its tables when needed). */
export class SnoopDatabase {
  readonly connection: Database;

  constructor(readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.connection = new Database(path, { create: true });
    this.connection.exec("PRAGMA journal_mode = WAL;");
    this.connection.exec(SCHEMA);
  }

  close(): void {
    this.connection.close();
  }
}

export function timestamp(): string {
  return new Date().toISOString();
}
