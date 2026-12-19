import { readFile, mkdir, rename, writeFile, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
const identity = z
  .object({
    apiOrigin: z.url(),
    tenantId: z.uuid(),
    outletId: z.uuid(),
    credential: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    displayName: z.string().min(1).max(100).optional(),
    activationExpiresAt: z.iso.datetime().nullable().optional(),
  })
  .strict();
export type SavedDisplay = z.infer<typeof identity>;
export interface SecretProvider {
  available(): Promise<boolean>;
  encrypt(value: string): Promise<Buffer>;
  decrypt(value: Buffer): Promise<{ result: string }>;
}
export class DeviceVault {
  constructor(
    private path: string,
    private provider: SecretProvider,
  ) {}
  available(): Promise<boolean> {
    return this.provider.available();
  }
  async load(): Promise<SavedDisplay | null> {
    let data: Buffer;
    try {
      data = await readFile(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    if (!(await this.provider.available()))
      throw new Error("Protected credential storage is unavailable");
    return identity.parse(
      JSON.parse((await this.provider.decrypt(data)).result),
    );
  }
  async save(input: SavedDisplay) {
    const value = identity.parse(input);
    if (!(await this.provider.available()))
      throw new Error("Protected credential storage is unavailable");
    const ciphertext = await this.provider.encrypt(JSON.stringify(value));
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    await writeFile(this.path + ".tmp", ciphertext, { mode: 0o600 });
    await rename(this.path + ".tmp", this.path);
  }
  async clear() {
    try {
      await unlink(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
