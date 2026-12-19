import { describe, expect, it } from "vitest";
import { readConfig } from "./index.js";

const key = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

describe("production configuration", () => {
  it("requires a private MFA key and HTTPS web origin", () => {
    expect(() =>
      readConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/kdsfac",
        WEB_ORIGIN: "http://manager.kdsfac.example",
        KDS_PLATFORM_MFA_KEY: key,
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "noreply@example.com",
      }),
    ).toThrow();
    expect(() =>
      readConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/kdsfac",
        WEB_ORIGIN: "https://manager.kdsfac.example",
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "noreply@example.com",
      }),
    ).toThrow();
  });

  it("rejects the example MFA key in production", () => {
    expect(() =>
      readConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/kdsfac",
        WEB_ORIGIN: "https://manager.kdsfac.example",
        KDS_PLATFORM_MFA_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "noreply@example.com",
      }),
    ).toThrow();
  });

  it("allows both independent HTTPS portal origins in production", () => {
    expect(
      readConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/kdsfac",
        WEB_ORIGINS: "https://manager.kdsfac.co.zw,https://sa.kdsfac.co.zw",
        KDS_PLATFORM_MFA_KEY: key,
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "noreply@example.com",
      }).WEB_ORIGINS,
    ).toEqual(["https://manager.kdsfac.co.zw", "https://sa.kdsfac.co.zw"]);
  });

  it("requires an SMTP host and sender address in production", () => {
    expect(() =>
      readConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/kdsfac",
        WEB_ORIGIN: "https://sa.kdsfac.co.zw",
        KDS_PLATFORM_MFA_KEY: key,
      }),
    ).toThrow();
    expect(
      readConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/kdsfac",
        WEB_ORIGIN: "https://sa.kdsfac.co.zw",
        KDS_PLATFORM_MFA_KEY: key,
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "noreply@example.com",
      }).SMTP_PORT,
    ).toBe(587);
  });
});
