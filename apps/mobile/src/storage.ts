import { openDatabaseSync } from "expo-sqlite";
import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import { SqliteJournal, type JournalDatabase, type JournalScope } from "@kdsfac/client-data/sqlite-journal";

export function journalDriver(db: ReturnType<typeof openDatabaseSync>): JournalDatabase {
  return {
    exec: (sql) => db.execSync(sql),
    prepare: (sql) => ({
      get: (...values) => db.getFirstSync<Record<string, unknown>>(sql, ...values) ?? undefined,
      all: (...values) => db.getAllSync<Record<string, unknown>>(sql, ...values),
      run: (...values) => db.runSync(sql, ...values),
    }),
    close: () => db.closeSync(),
  };
}

export async function openJournal(scope: JournalScope) {
  const key = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([
    scope.tenantId, scope.outletId, scope.actorId, scope.deviceId,
  ]));
  const name = `kitchen-${key}.sqlite`;
  return new SqliteJournal(journalDriver(openDatabaseSync(name)), `sqlite:${name}`, scope);
}
