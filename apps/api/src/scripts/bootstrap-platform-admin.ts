import "dotenv/config";
import { Database } from "@kdsfac/database";
import { PlatformAdminIdentityService } from "../modules/platform-admin/identity.js";

const email = process.env.KDS_PLATFORM_ADMIN_EMAIL,
  password = process.env.KDS_PLATFORM_ADMIN_PASSWORD,
  key = process.env.KDS_PLATFORM_MFA_KEY;
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
if (!email || !password || password.length < 16)
  throw new Error(
    "Set KDS_PLATFORM_ADMIN_EMAIL and a KDS_PLATFORM_ADMIN_PASSWORD of at least 16 characters",
  );
if (!key)
  throw new Error(
    "KDS_PLATFORM_MFA_KEY is required to bootstrap an administrator",
  );

const db = new Database(process.env.DATABASE_URL);
try {
  await db.assertMigrationsCurrent();
  const admin = await new PlatformAdminIdentityService(db, key).bootstrap(
    email,
    password,
  );
  console.log(
    JSON.stringify({
      id: admin.id,
      email: admin.email,
      otpauthUrl: admin.otpauthUrl,
      instructions:
        "Add this account to an authenticator now. The MFA secret is only shown by this command.",
    }),
  );
} finally {
  await db.close();
}
