// Run by the deploy workflow before each deploy. Makes what the Worker needs if it is missing, and changes nothing
// that already exists:
//   1. the D1 database "admin-console";
//   2. the console's own Cloudflare Access app for admin.njtek.uk, letting in only ADMIN_EMAIL;
// then writes the database id, the Access app's audience tag and the account id into wrangler.toml for this deploy.
// Needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and ADMIN_EMAIL in the environment.
import { readFileSync, writeFileSync } from "node:fs";

const HOST = "admin.njtek.uk";
const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, ADMIN_EMAIL: rawOwner } = process.env;
const owner = (rawOwner ?? "").trim().toLowerCase();
if (!token || !account || !owner) {
  console.error("Set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and ADMIN_EMAIL.");
  process.exit(1);
}

async function cf(method, path, body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(`${method} ${path}: ${(data.errors ?? []).map((e) => e.message).join("; ") || res.status}`);
  }
  return data.result;
}

const dbs = await cf("GET", "/d1/database?name=admin-console");
const db = dbs.find((d) => d.name === "admin-console") ?? (await cf("POST", "/d1/database", { name: "admin-console" }));
console.log(dbs.length ? "D1 database found." : "D1 database made.");

const apps = await cf("GET", "/access/apps?per_page=100");
let app = apps.find((a) => a.type === "self_hosted" && (a.domain === HOST || (a.self_hosted_domains ?? []).includes(HOST)));
if (!app) {
  app = await cf("POST", "/access/apps", {
    type: "self_hosted",
    name: "Admin console",
    domain: HOST,
    session_duration: "24h",
    app_launcher_visible: false,
  });
  await cf("POST", `/access/apps/${app.id}/policies`, {
    name: "Owner",
    decision: "allow",
    include: [{ email: { email: owner } }],
    precedence: 1,
  });
  console.log("Access app for the console made, owner only.");
} else {
  console.log("Access app for the console found; left as it is.");
}
if (!app.aud) throw new Error("The console's Access app has no audience tag.");

const path = new URL("../wrangler.toml", import.meta.url);
const toml = readFileSync(path, "utf8")
  .replace(/database_id = "[^"]*"/, `database_id = "${db.uuid}"`)
  .replace(/ACCESS_AUD = "[^"]*"/, `ACCESS_AUD = "${app.aud}"`)
  .replace(/ACCOUNT_ID = "[^"]*"/, `ACCOUNT_ID = "${account}"`);
writeFileSync(path, toml);
