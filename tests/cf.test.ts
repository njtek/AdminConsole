import { expect, it } from "vitest";
import { APPS } from "../src/apps";
import { AccessApi, POLICY_NAME, SERVICE_POLICY } from "../src/cf";
import { fakeCloudflare, OWNER } from "./fakes";

const app = APPS[0]!;

it("keeps the owner in every group and lists emails per app", async () => {
  const cf = fakeCloudflare();
  const api = new AccessApi("t", "acc", cf.http);
  const id = await api.setEmails(app.id, ["B@x.com"], OWNER);
  await api.setEmails(app.id, [], OWNER, { id });
  const groups = await api.groupEmails();
  expect(groups.get(app.id)?.emails).toEqual([OWNER]);
});

it("makes an Access app when the host has none, and adds the console policy once", async () => {
  const cf = fakeCloudflare();
  const api = new AccessApi("t", "acc", cf.http);
  await api.connect(app, "g1");
  await api.connect(app, "g1");
  expect(cf.state.apps).toHaveLength(1);
  const policies = cf.state.policies.get(cf.state.apps[0]!.id)!;
  expect(policies.map((p) => p.name)).toEqual([POLICY_NAME]);
  expect((await api.managedHosts([app.host])).get(app.host)).toBe(true);
});

it("leaves existing policies alone when it adds its own", async () => {
  const cf = fakeCloudflare();
  cf.state.apps.push({ id: "a0", name: "x", type: "self_hosted", domain: app.host });
  cf.state.policies.set("a0", [{ id: "p0", name: "Cloudflare account members", decision: "allow", include: [] }]);
  await new AccessApi("t", "acc", cf.http).connect(app, "g1");
  expect(cf.state.policies.get("a0")!.map((p) => p.name)).toEqual(["Cloudflare account members", POLICY_NAME]);
  expect(cf.state.calls.filter((c) => c.startsWith("PUT") || c.startsWith("DELETE"))).toEqual([]);
});

it("adds each new app token to the console's service policy", async () => {
  const cf = fakeCloudflare();
  cf.state.apps.push({ id: "c", name: "console", type: "self_hosted", domain: "admin.njtek.uk" });
  const api = new AccessApi("t", "acc", cf.http);
  await api.makeServiceToken("rbireghelper", "admin.njtek.uk");
  await api.makeServiceToken("rbireghelper", "admin.njtek.uk");
  const service = cf.state.policies.get("c")!.filter((p) => p.name === SERVICE_POLICY);
  expect(service).toHaveLength(1);
  expect(service[0]!.include).toHaveLength(2);
  expect(service[0]!.decision).toBe("non_identity");
});
