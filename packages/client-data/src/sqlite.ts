import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteJournal, type JournalScope } from "./sqlite-journal.js";

/** Node-only wrapper; the journal core is also used by the Android adapter. */
export class SqliteStore extends SqliteJournal {
  constructor(path: string, scope: JournalScope) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    super(db, `sqlite:${path}`, scope);
  }
}
