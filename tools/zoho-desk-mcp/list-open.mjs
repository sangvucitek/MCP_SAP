#!/usr/bin/env node
// List all tickets with statusType=Open across the org, paginated.

const {
  ZOHO_REGION = "com",
  ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET,
  ZOHO_REFRESH_TOKEN,
  ZOHO_ORG_ID,
  DEPARTMENT_ID,
  MAX,
} = process.env;

for (const [k, v] of [
  ["ZOHO_CLIENT_ID", ZOHO_CLIENT_ID],
  ["ZOHO_CLIENT_SECRET", ZOHO_CLIENT_SECRET],
  ["ZOHO_REFRESH_TOKEN", ZOHO_REFRESH_TOKEN],
  ["ZOHO_ORG_ID", ZOHO_ORG_ID],
]) if (!v) { console.error(`missing env: ${k}`); process.exit(1); }

const tokRes = await fetch(`https://accounts.zoho.${ZOHO_REGION}/oauth/v2/token`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: ZOHO_REFRESH_TOKEN,
    client_id: ZOHO_CLIENT_ID,
    client_secret: ZOHO_CLIENT_SECRET,
  }),
});
const { access_token } = JSON.parse(await tokRes.text());

const H = { Authorization: `Zoho-oauthtoken ${access_token}`, orgId: ZOHO_ORG_ID };
const base = `https://desk.zoho.${ZOHO_REGION}/api/v1`;

const max = Number(MAX ?? 1000);
const pageSize = 100;
const all = [];

for (let from = 0; from < max; from += pageSize) {
  const u = new URL(`${base}/tickets`);
  u.searchParams.set("limit", String(pageSize));
  u.searchParams.set("from", String(from));
  u.searchParams.set("include", "contacts,assignee,departments");
  u.searchParams.set("sortBy", "-modifiedTime");
  if (DEPARTMENT_ID) u.searchParams.set("departmentId", DEPARTMENT_ID);

  const r = await fetch(u, { headers: H });
  if (r.status === 204) break;
  const text = await r.text();
  if (!r.ok) { console.error(`list failed ${r.status}: ${text}`); process.exit(2); }
  const { data = [] } = JSON.parse(text);
  if (!data.length) break;
  // Filter to Open/On Hold status types client-side.
  // Citek uses custom status names like "O-Open"; statusType field is the canonical grouping.
  for (const t of data) {
    const st = t.statusType || "";
    if (st === "Open" || (t.status || "").toLowerCase().includes("open")) all.push(t);
  }
  if (data.length < pageSize) break;
}

// Sort by modifiedTime desc (most recently active first)
all.sort((a, b) => String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || "")));

const byDept = {};
for (const t of all) {
  const d = t.departmentId || "(unassigned)";
  byDept[d] = (byDept[d] || 0) + 1;
}

console.log(`=== TOTAL OPEN TICKETS: ${all.length} ===`);
console.log("\nby departmentId:");
for (const [d, n] of Object.entries(byDept).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${d}  ${n}`);
}

console.log("\nby priority:");
const byPri = {};
for (const t of all) byPri[t.priority || "(none)"] = (byPri[t.priority || "(none)"] || 0) + 1;
for (const [p, n] of Object.entries(byPri).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(p).padEnd(12)} ${n}`);
}

console.log("\n=== TICKETS (sorted by modifiedTime desc) ===");
console.log("#".padEnd(7) + " | " + "Status".padEnd(10) + " | " + "Priority".padEnd(12) + " | " + "Contact".padEnd(28) + " | " + "Modified".padEnd(20) + " | " + "Subject");
console.log("-".repeat(140));
for (const t of all) {
  const contact = t.contact
    ? `${t.contact.firstName ?? ""} ${t.contact.lastName ?? ""}`.trim() || (t.contact.email ?? "")
    : "";
  const mod = (t.modifiedTime || "").replace("T", " ").replace(/\..*$/, "").replace("Z", "");
  console.log(
    String(t.ticketNumber).padEnd(7) + " | " +
    String(t.status ?? "").padEnd(10) + " | " +
    String(t.priority ?? "").padEnd(12) + " | " +
    contact.slice(0, 28).padEnd(28) + " | " +
    mod.padEnd(20) + " | " +
    String(t.subject ?? "").slice(0, 60)
  );
}
