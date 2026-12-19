import { Sequelize, QueryTypes, type Transaction } from "sequelize";
import { readFile } from "node:fs/promises";
export type Tx = Transaction;
export const migrations = [
  "001-foundation",
  "002-kitchen-device-controls",
  "003-outlet-operations",
  "004-platform-administrators",
  "005-station-printing",
  "006-desktop-activation",
  "007-manager-outlet-access",
  "008-tenant-registration-status",
  "009-manager-login-and-tenant-contact",
  "010-platform-admin-email-otp",
  "011-menu-extras-inventory-salaries",
  "012-outlet-contact-details",
  "013-capacity-pricing-plans",
  "014-billing-cycle-and-platform-pricing",
] as const;
export class Database {
  readonly sequelize: Sequelize;
  constructor(url: string) {
    this.sequelize = new Sequelize(url, {
      dialect: "postgres",
      logging: false,
      pool: { max: 12, min: 0 },
    });
  }
  async rows<T extends object = Record<string, any>>(
    sql: string,
    replacements: Record<string, unknown> = {},
    tx?: Tx,
  ): Promise<T[]> {
    return this.sequelize.query<T>(sql, {
      replacements,
      type: QueryTypes.SELECT,
      ...(tx ? { transaction: tx } : {}),
    });
  }
  async exec(sql: string, replacements: Record<string, unknown> = {}, tx?: Tx) {
    await this.sequelize.query(sql, {
      replacements,
      ...(tx ? { transaction: tx } : {}),
    });
  }
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.sequelize.transaction(fn);
  }
  async migrate() {
    await this.transaction(async (tx) => {
      await this.exec("SELECT pg_advisory_xact_lock(773902)", {}, tx);
      await this.exec(
        "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())",
        {},
        tx,
      );
      for (const name of migrations) {
        const applied = await this.rows(
          "SELECT name FROM schema_migrations WHERE name=:name",
          { name },
          tx,
        );
        if (applied.length) continue;
        await this.exec(
          await readFile(
            new URL(`./migrations/${name}.sql`, import.meta.url),
            "utf8",
          ),
          {},
          tx,
        );
        await this.exec(
          "INSERT INTO schema_migrations(name) VALUES (:name)",
          { name },
          tx,
        );
      }
    });
  }
  async assertMigrationsCurrent() {
    const applied = await this.rows<{ name: string }>(
      "SELECT name FROM schema_migrations",
    );
    if (migrations.some((name) => !applied.some((row) => row.name === name)))
      throw new Error("Migrations pending; run db:migrate");
  }
  async rollback() {
    throw new Error(
      "Foundation rollback is destructive. Restore a verified backup into a new database; see docs/operations/restore.md.",
    );
  }
  async close() {
    await this.sequelize.close();
  }
}
