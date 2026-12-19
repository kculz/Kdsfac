import { describe, expect, it } from "vitest";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  newTotpSecret,
  totpAt,
  verifyTotp,
} from "./totp.js";

describe("platform administrator MFA", () => {
  it("matches the RFC 6238 six-digit SHA-1 vector", () => {
    expect(totpAt("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59)).toBe("287082");
  });

  it("accepts only a nearby time window and rejects malformed codes", () => {
    const secret = newTotpSecret(),
      now = 1_700_000_000_000,
      code = totpAt(secret, Math.floor(now / 1000 / 30) * 30);
    expect(verifyTotp(secret, code, now)).toBe(Math.floor(now / 1000 / 30));
    expect(verifyTotp(secret, "abc123", now)).toBeUndefined();
    expect(verifyTotp(secret, "000000", now + 300_000)).toBeUndefined();
  });

  it("encrypts MFA secrets with authenticated encryption", () => {
    const key = Buffer.alloc(32, 7).toString("base64url"),
      secret = newTotpSecret(),
      ciphertext = encryptTotpSecret(secret, key);
    expect(ciphertext).not.toContain(secret);
    expect(decryptTotpSecret(ciphertext, key)).toBe(secret);
    expect(() =>
      decryptTotpSecret(ciphertext, Buffer.alloc(32, 8).toString("base64url")),
    ).toThrow();
  });
});
