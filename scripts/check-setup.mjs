// Read-only check, run by CI on ready pull requests: is everything the deploy needs in place?
// Prints one line per check and never prints the token or the email. Changes nothing.
const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, ADMIN_EMAIL: owner } = process.env;
const lines = [];
let failed = false;
const note = (ok, what) => {
  lines.push(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};

note(!!token, "secret CLOUDFLARE_API_TOKEN is available to this repo");
note(!!account, "secret CLOUDFLARE_ACCOUNT_ID is available to this repo");
note(!!(owner ?? "").trim(), "variable ADMIN_EMAIL is set");

// For the Security tab only: shown, but the check still passes without them.
const warn = (ok, what) => lines.push(`${ok ? "ok  " : "WARN"} ${what}`);

async function get(path) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error((data.errors ?? []).map((e) => e.message).join("; ") || String(res.status));
  return data.result;
}

async function check(what, path) {
  try {
    await get(path);
    note(true, what);
  } catch (e) {
    note(false, `${what}: ${e.message}`);
  }
}

if (token && account) {
  const a = `/accounts/${account}`;
  await check("token can read Access apps and policies", `${a}/access/apps?per_page=1`);
  await check("token can read Access groups", `${a}/access/groups?per_page=1`);
  await check("token can read Access service tokens", `${a}/access/service_tokens?per_page=1`);
  await check("token can read D1 databases", `${a}/d1/database?per_page=1`);
  await check("token can read Workers scripts", `${a}/workers/scripts`);
  try {
    await get(`${a}/access/logs/access_requests?limit=1`);
    warn(true, "Security tab: token can read the Access sign-in log");
  } catch (e) {
    warn(false, `Security tab: token can read the Access sign-in log (Access: Audit Logs Read): ${e.message}`);
  }
  try {
    await get(`${a}/rules/lists`);
    warn(true, "Auto-ban: token can read IP lists (edit is tried on the first run)");
  } catch (e) {
    warn(false, `Auto-ban: token can read IP lists (Account Filter Lists Edit): ${e.message}`);
  }
  try {
    const zones = await get(`/zones?name=njtek.uk`);
    note(zones.length === 1, "token can see the njtek.uk zone");
    if (zones[0]) {
      await check("token can read njtek.uk DNS records", `/zones/${zones[0].id}/dns_records?per_page=1`);
      await check("token can read njtek.uk Workers routes", `/zones/${zones[0].id}/workers/routes`);
      try {
        const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            query: "query($z:String!){viewer{zones(filter:{zoneTag:$z}){settings{httpRequestsAdaptiveGroups{enabled}}}}}",
            variables: { z: zones[0].id },
          }),
          signal: AbortSignal.timeout(20_000),
        });
        const data = await res.json();
        warn(res.ok && !data.errors, "Security tab: token can read njtek.uk analytics (Zone Analytics Read)");
      } catch (e) {
        warn(false, `Security tab: token can read njtek.uk analytics: ${e.message}`);
      }
    }
  } catch (e) {
    note(false, `token can see the njtek.uk zone: ${e.message}`);
  }
}

console.log(lines.join("\n"));
console.log(failed ? "Something is missing; see the FAIL lines." : "All there. Edit rights are tried for real on the first deploy.");
if (failed) process.exit(1);
