#!/usr/bin/env node
// One-shot helper: exchanges a Zoho OAuth grant code for a refresh token.
//
// Usage (reads from env):
//   ZOHO_REGION=com ZOHO_CLIENT_ID=... ZOHO_CLIENT_SECRET=... ZOHO_GRANT_CODE=... \
//     node exchange-grant-code.mjs
//
// Grant codes expire 10 minutes after generation and are single-use. Run
// immediately after generating the code in api-console.zoho.<region>.
//
// Prints the refresh_token on stdout. Paste it into ZOHO_REFRESH_TOKEN in
// .mcp.json, then clear ZOHO_GRANT_CODE.

const {
  ZOHO_REGION = "com",
  ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET,
  ZOHO_GRANT_CODE,
} = process.env;

for (const [k, v] of [
  ["ZOHO_CLIENT_ID", ZOHO_CLIENT_ID],
  ["ZOHO_CLIENT_SECRET", ZOHO_CLIENT_SECRET],
  ["ZOHO_GRANT_CODE", ZOHO_GRANT_CODE],
]) if (!v) { console.error(`missing env: ${k}`); process.exit(1); }

const res = await fetch(`https://accounts.zoho.${ZOHO_REGION}/oauth/v2/token`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "authorization_code",
    code: ZOHO_GRANT_CODE,
    client_id: ZOHO_CLIENT_ID,
    client_secret: ZOHO_CLIENT_SECRET,
  }),
});
const text = await res.text();
if (!res.ok) { console.error(`exchange failed (${res.status}): ${text}`); process.exit(2); }
const data = JSON.parse(text);

if (data.error) {
  console.error(`Zoho error: ${data.error}`);
  if (data.error === "invalid_code") {
    console.error("  → grant code is invalid, expired (>10 min), or already used.");
    console.error("  → generate a fresh one in api-console.zoho.com and retry immediately.");
  }
  process.exit(3);
}

if (!data.refresh_token) {
  console.error(`no refresh_token in response (missing 'offline' access_type?): ${text}`);
  console.error("  → when generating the grant code, ensure access_type=offline (default for Self Client).");
  process.exit(4);
}

// Human-friendly output on stderr, machine-parseable refresh_token on stdout.
console.error("=== Zoho grant code exchanged successfully ===");
console.error(`  scope:      ${data.scope ?? "(none)"}`);
console.error(`  api_domain: ${data.api_domain ?? "(none)"}`);
console.error(`  expires_in: ${data.expires_in ?? "?"}s (access token; refresh token is long-lived)`);
console.error("");
console.error("Paste the value below into ZOHO_REFRESH_TOKEN in .mcp.json,");
console.error("then clear ZOHO_GRANT_CODE (it's now consumed).");
console.error("");
console.log(data.refresh_token);
