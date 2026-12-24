import { describe, expect, it } from "vitest";
import { verifyAccessToken } from "../src/jwt";
import { claims, testKeys } from "./fakes";

describe("verifyAccessToken", async () => {
  const { fetcher, sign } = await testKeys();

  it("accepts a token for this team and audience", async () => {
    const got = await verifyAccessToken(await sign(claims({ email: "a@b.com" })), "team", "aud-1", fetcher);
    expect(got?.email).toBe("a@b.com");
  });

  it("refuses another audience, an expired token, another team and a bad signature", async () => {
    expect(await verifyAccessToken(await sign(claims({ aud: ["other"] })), "team", "aud-1", fetcher)).toBeNull();
    expect(await verifyAccessToken(await sign(claims({ exp: 1 })), "team", "aud-1", fetcher)).toBeNull();
    expect(await verifyAccessToken(await sign(claims({})), "otherteam", "aud-1", fetcher)).toBeNull();
    const token = await sign(claims({ email: "a@b.com" }));
    const forged = token.slice(0, token.lastIndexOf(".") + 1) + "AAAA";
    expect(await verifyAccessToken(forged, "team", "aud-1", fetcher)).toBeNull();
    expect(await verifyAccessToken(await sign(claims({}), "unknown-kid"), "team", "aud-1", fetcher)).toBeNull();
  });

  it("refuses everything when the audience is not set", async () => {
    expect(await verifyAccessToken(await sign(claims({})), "team", "", fetcher)).toBeNull();
    expect(await verifyAccessToken("", "team", "aud-1", fetcher)).toBeNull();
  });
});
