import { recentLog } from "../db";
import type { Env } from "../env";
import { Card, DataTable, EmptyState } from "../ui/components";
import { html } from "../ui/html";

export async function logBody(env: Env) {
  const rows = await recentLog(env.DB);
  return Card({
    title: "Recent changes",
    text: "Newest first, last 100. Times are UTC.",
    body: rows.length
      ? DataTable({ caption: "Changes", headers: ["When", "What"], rows: rows.map((r) => [html`${r.at}`, html`${r.what}`]) })
      : EmptyState({ text: "No changes yet." }),
  });
}
