import "dotenv/config";
import { Database } from "./index.js";
import { seed } from "./seed.js";
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL is required; copy .env.example to .env");
const db = new Database(url);
try {
  const command = process.argv[2];
  if (command === "migrate") await db.migrate();
  else if (command === "seed") {
    if (process.env.NODE_ENV === "production")
      throw new Error("Demo seed is disabled in production");
    if (!process.env.SEED_PASSWORD || process.env.SEED_PASSWORD.length < 12)
      throw new Error("Set SEED_PASSWORD with at least 12 characters");
    console.log(
      await seed(
        db,
        process.env.SEED_PASSWORD,
        process.env.NODE_ID,
        process.env.DEPLOYMENT_ROLE,
      ),
    );
  } else if (command === "rollback") await db.rollback();
  else throw new Error("Expected migrate, seed or rollback");
} finally {
  await db.close();
}
