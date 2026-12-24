import { expect, it } from "vitest";
import { monthStartUtc, recordCall, spendOf, validEmail } from "../src/db";
import { fakeD1 } from "./fakes";

it("starts the month at midnight India time", () => {
  expect(monthStartUtc(new Date("2026-12-24T10:00:00Z"))).toBe("2026-11-30 18:30:00");
  // 31 Dec 20:00 UTC is already 1 Jan in India
  expect(monthStartUtc(new Date("2026-12-31T20:00:00Z"))).toBe("2026-12-31 18:30:00");
});

it("adds up this month's spend for one person", async () => {
  const db = fakeD1();
  await recordCall(db, { email: "A@x.com", app: "r", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0.25 });
  await recordCall(db, { email: "a@x.com", app: "r", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0.5 });
  expect(await spendOf(db, "a@x.com")).toBeCloseTo(0.75);
});

it("checks emails", () => {
  expect(validEmail("a@b.co")).toBe(true);
  expect(validEmail("a b@c.com")).toBe(false);
  expect(validEmail("<a>@c.com")).toBe(false);
});
