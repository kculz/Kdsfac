import type { Database } from "@kdsfac/database";
import { IdentityService, StaffService } from "../modules/identity/index.js";
import { CommandService } from "../modules/synchronization/index.js";
import { CatalogService } from "../modules/catalog/index.js";
import { KitchenService } from "../modules/kitchen/index.js";
import { OrderingService } from "../modules/ordering/index.js";
import { DeviceService } from "../modules/devices/index.js";
import { TenancyService } from "../modules/tenancy/index.js";
import { StationService } from "../modules/routing/index.js";
export function services(db: Database, nodeId: string, role: "edge" | "cloud") {
  const identity = new IdentityService(db),
    commands = new CommandService(db, nodeId, role, (p, tx) =>
      identity.refreshDeviceScope(p, tx),
    ),
    stations = new StationService(db, commands),
    catalog = new CatalogService(db, stations, commands),
    kitchen = new KitchenService(db, commands);
  return {
    commands,
    catalog,
    kitchen,
    identity,
    staff: new StaffService(db, commands),
    stations,
    ordering: new OrderingService(db, catalog, kitchen, commands),
    devices: new DeviceService(db, commands, stations),
    tenancy: new TenancyService(db, commands, nodeId, role),
  };
}
