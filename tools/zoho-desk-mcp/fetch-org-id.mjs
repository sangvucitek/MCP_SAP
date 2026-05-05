#!/usr/bin/env node
// One-shot helper to discover the Zoho Desk orgId for your account.
// Usage:
//   ZOHO_REGION=com ZOHO_CLIENT_ID=... ZOHO_CLIENT_SECRET=... ZOHO_REFRESH_TOKEN=... \
//     node fetch-org-id.mjs
// Prints one org per line: <id>  <companyName>

const {
  ZOHO_REGION = "com",
  ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET,
  ZOHO_REFRESH_TOKEN,
} = process.env;

for (const [k, v] of [
  ["ZOHO_CLIENT_ID", ZOHO_CLIENT_ID],
  ["ZOHO_CLIENT_SECRET", ZOHO_CLIENT_SECRET],
  ["ZOHO_REFRESH_TOKEN", ZOHO_REFRESH_TOKEN],
]) if (!v) { console.error(`missing env: ${k}`); process.exit(1); }

const tokenRes = await fetch(`https://accounts.zoho.${ZOHO_REGION}/oauth/v2/token`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: ZOHO_REFRESH_TOKEN,
    client_id: ZOHO_CLIENT_ID,
    client_secret: ZOHO_CLIENT_SECRET,
  }),
});
const tokenText = await tokenRes.text();
if (!tokenRes.ok) { console.error(`token refresh failed (${tokenRes.status}): ${tokenText}`); process.exit(2); }
const { access_token } = JSON.parse(tokenText);
if (!access_token) { console.error(`no access_token in response: ${tokenText}`); process.exit(3); }

const orgRes = await fetch(`https://desk.zoho.${ZOHO_REGION}/api/v1/organizations`, {
  headers: { Authorization: `Zoho-oauthtoken ${access_token}` },
});
const orgText = await orgRes.text();
if (!orgRes.ok) { console.error(`organizations fetch failed (${orgRes.status}): ${orgText}`); process.exit(4); }
const { data = [] } = JSON.parse(orgText);
if (!data.length) { console.error("no organizations returned; check the refresh token scopes include Desk.basic.READ or Desk.settings.READ"); process.exit(5); }

for (const o of data) {
  console.log(`${o.id}\t${o.companyName ?? ""}\t${o.portalURL ?? ""}`);
}
