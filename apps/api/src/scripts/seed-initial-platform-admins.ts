import "dotenv/config";
import { Database } from "@kdsfac/database";
import { PlatformAdminIdentityService } from "../modules/platform-admin/identity.js";

const accounts = [
  {
    email: "admin@kdsfac.co.zw",
    password: process.env.KDS_PLATFORM_ADMIN_KDS_PASSWORD || "dontknow",
  },
  {
    email: "munyamakudzi@gmail.com",
    password:
      process.env.KDS_PLATFORM_ADMIN_MUNYAMAKUDZI_PASSWORD || "dontknow",
  },
];

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
if (!process.env.KDS_PLATFORM_MFA_KEY)
  throw new Error("KDS_PLATFORM_MFA_KEY is required to seed administrators");

const db = new Database(process.env.DATABASE_URL);
try {
  await db.assertMigrationsCurrent();
  const identity = new PlatformAdminIdentityService(
    db,
    process.env.KDS_PLATFORM_MFA_KEY,
  );
  const results = await db.transaction(async (tx) => {
    const seeded = [];
    for (const account of accounts) {
      const result = await identity.upsertSeedAdmin(
        account.email,
        account.password,
        tx,
      );
      seeded.push(result);
    }
    return seeded;
  });
  console.log(
    JSON.stringify(
      {
        admins: results,
        instructions:
          "Super admin accounts have been seeded. Add each newly created account to an authenticator using its otpauthUrl, or use Email OTP during login.",
      },
      null,
      2,
    ),
  );
} finally {
  await db.close();
}
