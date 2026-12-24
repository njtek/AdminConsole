import { expect, it } from "vitest";
import { hint, seal, unseal } from "../src/secret";

it("seals and unseals a key, and refuses a short secret", async () => {
  const secret = "a test secret that is long enough";
  const sealed = await seal("sk-ant-123456", secret);
  expect(sealed).not.toContain("sk-ant");
  expect(await unseal(sealed, secret)).toBe("sk-ant-123456");
  await expect(unseal(sealed, "another secret that is long")).rejects.toThrow();
  await expect(seal("x", "short")).rejects.toThrow();
  expect(hint("sk-ant-123456")).toBe("…3456");
});
