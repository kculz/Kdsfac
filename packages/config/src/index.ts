import { z } from "zod";
const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().startsWith("postgres"),
  DEPLOYMENT_ROLE: z.enum(["edge", "cloud"]).default("cloud"),
  NODE_ID: z.string().min(1).default("cloud-local"),
  WEB_ORIGIN: z.url().default("http://localhost:5173"),
});
export const readConfig = (env: Record<string, string | undefined>) =>
  schema.parse(env);
