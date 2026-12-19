import { z } from "zod";
const defaultOrigins = "http://localhost:5173,http://localhost:5174";
const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().startsWith("postgres"),
    DEPLOYMENT_ROLE: z.enum(["edge", "cloud"]).default("cloud"),
    NODE_ID: z.string().min(1).default("cloud-local"),
    WEB_ORIGINS: z.string().optional(),
    WEB_ORIGIN: z.url().optional(),
    KDS_PLATFORM_MFA_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .optional(),
    SMTP_HOST: z.string().trim().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: z.stringbool().default(false),
    SMTP_USER: z.string().trim().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    EMAIL_FROM: z.email().optional(),
  })
  .superRefine((value, context) => {
    const origins = (value.WEB_ORIGINS ?? value.WEB_ORIGIN ?? defaultOrigins)
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (!origins.length)
      context.addIssue({
        code: "custom",
        path: ["WEB_ORIGINS"],
        message: "At least one web origin is required",
      });
    for (const origin of origins) {
      if (!z.url().safeParse(origin).success)
        context.addIssue({
          code: "custom",
          path: ["WEB_ORIGINS"],
          message: `Invalid web origin: ${origin}`,
        });
      if (value.NODE_ENV === "production" && !origin.startsWith("https://"))
        context.addIssue({
          code: "custom",
          path: ["WEB_ORIGINS"],
          message: "Production web origins must use HTTPS",
        });
    }
    if (value.NODE_ENV === "production" && !value.KDS_PLATFORM_MFA_KEY)
      context.addIssue({
        code: "custom",
        path: ["KDS_PLATFORM_MFA_KEY"],
        message: "Required in production to protect platform administrator MFA",
      });
    if (
      value.NODE_ENV === "production" &&
      value.KDS_PLATFORM_MFA_KEY ===
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    )
      context.addIssue({
        code: "custom",
        path: ["KDS_PLATFORM_MFA_KEY"],
        message: "Replace the development placeholder with a private key",
      });
    if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD))
      context.addIssue({
        code: "custom",
        path: ["SMTP_USER"],
        message: "SMTP_USER and SMTP_PASSWORD must be configured together",
      });
    if (value.SMTP_HOST && !value.EMAIL_FROM)
      context.addIssue({
        code: "custom",
        path: ["EMAIL_FROM"],
        message: "EMAIL_FROM is required when SMTP_HOST is configured",
      });
    if (
      value.NODE_ENV === "production" &&
      value.DEPLOYMENT_ROLE === "cloud" &&
      !value.SMTP_HOST
    )
      context.addIssue({
        code: "custom",
        path: ["SMTP_HOST"],
        message: "SMTP_HOST is required for production cloud platform email",
      });
    if (
      value.NODE_ENV === "production" &&
      value.DEPLOYMENT_ROLE === "cloud" &&
      !value.EMAIL_FROM
    )
      context.addIssue({
        code: "custom",
        path: ["EMAIL_FROM"],
        message: "EMAIL_FROM is required for production cloud platform email",
      });
  });
export const readConfig = (env: Record<string, string | undefined>) => {
  const config = schema.parse(env);
  return {
    ...config,
    WEB_ORIGINS: (config.WEB_ORIGINS ?? config.WEB_ORIGIN ?? defaultOrigins)
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
};
