import { randomUUID } from "node:crypto";
import { Database } from "./index.js";
import { hashPassword } from "./password.js";
export const seedIds = {
  tenant: "10000000-0000-4000-8000-000000000001",
  outlet: "10000000-0000-4000-8000-000000000002",
  user: "10000000-0000-4000-8000-000000000003",
  role: "10000000-0000-4000-8000-000000000004",
  station: "10000000-0000-4000-8000-000000000005",
  menu: "10000000-0000-4000-8000-000000000006",
};
export async function seed(
  db: Database,
  password: string,
  nodeId = "cloud-local",
  role = "cloud",
) {
  await db.transaction(async (tx) => {
    const p = {
      ...seedIds,
      password: hashPassword(password),
      nodeId,
      mode: role === "edge" ? "edge_primary" : "cloud_primary",
    };
    await db.exec(
      `INSERT INTO tenants(id,name,created_at) VALUES (:tenant,'Demo Kitchen',now()) ON CONFLICT DO NOTHING; INSERT INTO outlets(id,tenant_id,name) VALUES (:outlet,:tenant,'Harare Demo') ON CONFLICT DO NOTHING; INSERT INTO users VALUES (:user,:tenant,'owner@kdsfac.local',:password) ON CONFLICT DO NOTHING; INSERT INTO roles VALUES (:role,:tenant,'Owner') ON CONFLICT DO NOTHING; INSERT INTO user_outlet_roles VALUES (:tenant,:outlet,:user,:role) ON CONFLICT DO NOTHING; INSERT INTO outlet_authorities(tenant_id,outlet_id,authority_node_id,authority_epoch,mode) VALUES (:tenant,:outlet,:nodeId,1,:mode) ON CONFLICT DO NOTHING; INSERT INTO stations VALUES (:station,:tenant,:outlet,'Grill') ON CONFLICT DO NOTHING; INSERT INTO menu_items(id,tenant_id,outlet_id,station_id,name,price_minor,currency) VALUES (:menu,:tenant,:outlet,:station,'Flame grilled chicken',850,'USD') ON CONFLICT DO NOTHING`,
      p,
      tx,
    );
    for (const permission of [
      "orders.write",
      "orders.read",
      "kitchen.read",
      "kitchen.bump",
      "kitchen.start",
      "kitchen.recall",
      "devices.manage",
      "catalog.manage",
      "routing.manage",
      "staff.manage",
      "orders.amend",
      "orders.cancel",
      "outlets.create",
      "printing.manage",
    ]) {
      await db.exec(
        "INSERT INTO permissions VALUES (:permission) ON CONFLICT DO NOTHING; INSERT INTO role_permissions VALUES (:tenant,:role,:permission) ON CONFLICT DO NOTHING",
        { ...p, permission },
        tx,
      );
    }
  });
  return { ...seedIds, seedRun: randomUUID() };
}
