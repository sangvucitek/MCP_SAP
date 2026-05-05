#!/usr/bin/env node
// Fetch full ticket content by ticketNumber: ticket details, all threads, and
// latest conversation content. Read-only. For ad-hoc inspection.
//
// Usage:
//   TICKET_NUMBER=34418 node fetch-ticket.mjs

const {
  ZOHO_REGION = "com",
  ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET,
  ZOHO_REFRESH_TOKEN,
  ZOHO_ORG_ID,
  TICKET_NUMBER,
} = process.env;

for (const [k, v] of [
  ["ZOHO_CLIENT_ID", ZOHO_CLIENT_ID],
  ["ZOHO_CLIENT_SECRET", ZOHO_CLIENT_SECRET],
  ["ZOHO_REFRESH_TOKEN", ZOHO_REFRESH_TOKEN],
  ["ZOHO_ORG_ID", ZOHO_ORG_ID],
  ["TICKET_NUMBER", TICKET_NUMBER],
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

// 1. Search by ticketNumber
const searchRes = await fetch(`${base}/tickets/search?ticketNumber=${TICKET_NUMBER}&limit=1`, { headers: H });
const searchBody = await searchRes.text();
if (!searchRes.ok) { console.error(`search failed ${searchRes.status}: ${searchBody}`); process.exit(2); }
const searchJson = JSON.parse(searchBody);
const found = searchJson.data?.[0];
if (!found) { console.error(`ticket #${TICKET_NUMBER} not found`); process.exit(3); }
const ticketId = found.id;

// 2. Full ticket with includes
const detRes = await fetch(`${base}/tickets/${ticketId}?include=contacts,assignee,departments,team`, { headers: H });
const ticket = JSON.parse(await detRes.text());

// 3. All threads
const thRes = await fetch(`${base}/tickets/${ticketId}/threads?limit=50`, { headers: H });
const threads = JSON.parse(await thRes.text()).data || [];

// 4. Full content for each thread
const enriched = [];
for (const t of threads) {
  const r = await fetch(`${base}/tickets/${ticketId}/threads/${t.id}?include=plainText`, { headers: H });
  if (r.ok) enriched.push(JSON.parse(await r.text()));
}

// 5. Comments too
const cRes = await fetch(`${base}/tickets/${ticketId}/comments?limit=50`, { headers: H });
const comments = cRes.ok ? (JSON.parse(await cRes.text()).data || []) : [];

console.log("=== TICKET ===");
console.log(JSON.stringify({
  id: ticket.id,
  ticketNumber: ticket.ticketNumber,
  subject: ticket.subject,
  status: ticket.status,
  priority: ticket.priority,
  category: ticket.category,
  subCategory: ticket.subCategory,
  classification: ticket.classification,
  channel: ticket.channel,
  departmentId: ticket.departmentId,
  assignee: ticket.assignee ? `${ticket.assignee.firstName ?? ""} ${ticket.assignee.lastName ?? ""}`.trim() : null,
  contact: ticket.contact ? `${ticket.contact.firstName ?? ""} ${ticket.contact.lastName ?? ""} <${ticket.contact.email ?? ""}>`.trim() : null,
  createdTime: ticket.createdTime,
  modifiedTime: ticket.modifiedTime,
  dueDate: ticket.dueDate,
  description: ticket.description,
}, null, 2));

console.log(`\n=== THREADS (${enriched.length}) ===`);
for (const th of enriched) {
  console.log(`\n--- thread ${th.id}  [${th.channel ?? "?"}  ${th.direction ?? "?"}]  by ${th.author?.name ?? "?"} <${th.author?.email ?? ""}>  @ ${th.createdTime ?? ""}`);
  console.log(`summary: ${th.summary ?? ""}`);
  const body = th.plainText ?? th.content ?? "";
  console.log("body:");
  console.log(body.split("\n").map(l => "  " + l).join("\n"));
}

console.log(`\n=== COMMENTS (${comments.length}) ===`);
for (const c of comments) {
  console.log(`\n--- comment ${c.id}  by ${c.commenterId ?? "?"}  public=${c.isPublic}  @ ${c.commentedTime ?? ""}`);
  console.log((c.content ?? "").split("\n").map(l => "  " + l).join("\n"));
}
