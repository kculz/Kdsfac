import * as SecureStore from "expo-secure-store";
import { z } from "zod";
const savedDisplay = z.object({
  apiOrigin: z.string().url(),
  tenantId: z.string().uuid(),
  outletId: z.string().uuid(),
  credential: z.string().min(32).max(128),
}).strict();
const key = "kdsfac.display.v1";
export class MobileVault {
  available() { return SecureStore.isAvailableAsync(); }
  async load() {
    const value = await SecureStore.getItemAsync(key);
    return value ? savedDisplay.parse(JSON.parse(value)) : null;
  }
  async save(value: z.infer<typeof savedDisplay>) {
    if (!(await this.available())) throw new Error("Protected credential storage is unavailable");
    await SecureStore.setItemAsync(key, JSON.stringify(savedDisplay.parse(value)));
  }
  async clear() { await SecureStore.deleteItemAsync(key); }
}
