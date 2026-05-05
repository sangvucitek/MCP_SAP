#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const {
  ZOHO_REGION = "com",
  ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET,
  ZOHO_REFRESH_TOKEN,
  ZOHO_ORG_ID,
  ZOHO_DEFAULT_DEPARTMENT_ID,
} = process.env;

const missing = [
  ["ZOHO_CLIENT_ID", ZOHO_CLIENT_ID],
  ["ZOHO_CLIENT_SECRET", ZOHO_CLIENT_SECRET],
  ["ZOHO_REFRESH_TOKEN", ZOHO_REFRESH_TOKEN],
  ["ZOHO_ORG_ID", ZOHO_ORG_ID],
].filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.error(`[zoho-desk-mcp] missing env: ${missing.join(", ")}`);
  process.exit(1);
}

const ACCOUNTS_HOST = `https://accounts.zoho.${ZOHO_REGION}`;
const DESK_HOST = `https://desk.zoho.${ZOHO_REGION}/api/v1`;

let tokenCache = null;

async function getAccessToken() {
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt > now + 60_000) return tokenCache.token;

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: ZOHO_REFRESH_TOKEN,
    client_id: ZOHO_CLIENT_ID,
    client_secret: ZOHO_CLIENT_SECRET,
  });
  const res = await fetch(`${ACCOUNTS_HOST}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token refresh ${res.status}: ${text}`);
  const data = JSON.parse(text);
  if (!data.access_token) throw new Error(`token refresh: no access_token in ${text}`);
  tokenCache = {
    token: data.access_token,
    expiresAt: now + (data.expires_in ?? 3600) * 1000,
  };
  return data.access_token;
}

async function desk(method, path, { query, body, retry = true } = {}) {
  const url = new URL(`${DESK_HOST}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  const token = await getAccessToken();
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Zoho-oauthtoken ${token}`,
      orgId: ZOHO_ORG_ID,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) {
    tokenCache = null;
    return desk(method, path, { query, body, retry: false });
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`Zoho Desk ${method} ${path} ${res.status}: ${text}`);
  if (res.status === 204 || !text) return { ok: true };
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

const TOOLS = [
  {
    name: "zoho_desk_list_tickets",
    description: "List tickets, newest first. Paginated. Optional filters by department/status/assignee.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        from: { type: "integer", minimum: 0, default: 0, description: "Offset for pagination (0-based)." },
        departmentId: { type: "string" },
        status: { type: "string", description: "e.g. Open, On Hold, Escalated, Closed" },
        assigneeId: { type: "string" },
        viewId: { type: "string", description: "Use a saved Zoho Desk view." },
        include: { type: "string", description: "Comma-separated: contacts,assignee,departments,team,isRead" },
      },
    },
  },
  {
    name: "zoho_desk_get_ticket",
    description: "Fetch a ticket by ID with optional includes.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        include: { type: "string", description: "Comma-separated: contacts,products,assignee,departments,team,skills" },
      },
    },
  },
  {
    name: "zoho_desk_search_tickets",
    description: "Search tickets. Supports keyword (_all) plus structured filters.",
    inputSchema: {
      type: "object",
      properties: {
        _all: { type: "string", description: "Free-text search across ticket fields." },
        subject: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        status: { type: "string" },
        statusType: { type: "string", description: "Open | Closed | On Hold" },
        priority: { type: "string" },
        channel: { type: "string" },
        departmentId: { type: "string" },
        contactId: { type: "string" },
        assigneeId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        from: { type: "integer", minimum: 0, default: 0 },
      },
    },
  },
  {
    name: "zoho_desk_list_ticket_threads",
    description: "List conversation threads on a ticket.",
    inputSchema: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        from: { type: "integer", minimum: 0, default: 0 },
      },
    },
  },
  {
    name: "zoho_desk_get_thread_content",
    description: "Fetch the full content of a single thread (includes body, attachments metadata).",
    inputSchema: {
      type: "object",
      required: ["ticketId", "threadId"],
      properties: {
        ticketId: { type: "string" },
        threadId: { type: "string" },
        include: { type: "string", description: "e.g. plainText, attachments, inlineImages" },
      },
    },
  },
  {
    name: "zoho_desk_add_ticket_comment",
    description: "Add a comment (public or private) to a ticket.",
    inputSchema: {
      type: "object",
      required: ["ticketId", "content"],
      properties: {
        ticketId: { type: "string" },
        content: { type: "string", description: "Comment body. Plain text or HTML." },
        isPublic: { type: "boolean", default: false, description: "true = visible to requester, false = internal." },
        contentType: { type: "string", enum: ["plainText", "html"], default: "plainText" },
      },
    },
  },
  {
    name: "zoho_desk_update_ticket",
    description: "Update ticket fields (status, priority, assignee, category, subcategory, subject, etc.).",
    inputSchema: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: { type: "string" },
        status: { type: "string" },
        priority: { type: "string" },
        assigneeId: { type: "string" },
        category: { type: "string" },
        subCategory: { type: "string" },
        subject: { type: "string" },
        classification: { type: "string" },
        dueDate: { type: "string", description: "ISO-8601." },
      },
    },
  },
  {
    name: "zoho_desk_list_contacts",
    description: "List contacts, paginated.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        from: { type: "integer", minimum: 0, default: 0 },
        searchStr: { type: "string", description: "Substring search across name/email." },
      },
    },
  },
  {
    name: "zoho_desk_get_contact",
    description: "Fetch a contact by ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
      },
    },
  },
  {
    name: "zoho_desk_list_departments",
    description: "List all departments in the organization.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "zoho_desk_list_agents",
    description: "List agents, optionally scoped to a department.",
    inputSchema: {
      type: "object",
      properties: {
        departmentId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        from: { type: "integer", minimum: 0, default: 0 },
      },
    },
  },
];

function applyDefaultDepartment(query) {
  if (ZOHO_DEFAULT_DEPARTMENT_ID && !query.departmentId) {
    query.departmentId = ZOHO_DEFAULT_DEPARTMENT_ID;
  }
  return query;
}

const handlers = {
  zoho_desk_list_tickets: (a) => desk("GET", "/tickets", { query: applyDefaultDepartment({ ...a }) }),
  zoho_desk_get_ticket: ({ id, include }) => desk("GET", `/tickets/${encodeURIComponent(id)}`, { query: { include } }),
  zoho_desk_search_tickets: (a) => desk("GET", "/tickets/search", { query: applyDefaultDepartment({ ...a }) }),
  zoho_desk_list_ticket_threads: ({ ticketId, ...rest }) =>
    desk("GET", `/tickets/${encodeURIComponent(ticketId)}/threads`, { query: rest }),
  zoho_desk_get_thread_content: ({ ticketId, threadId, include }) =>
    desk("GET", `/tickets/${encodeURIComponent(ticketId)}/threads/${encodeURIComponent(threadId)}`, { query: { include } }),
  zoho_desk_add_ticket_comment: ({ ticketId, content, isPublic = false, contentType = "plainText" }) =>
    desk("POST", `/tickets/${encodeURIComponent(ticketId)}/comments`, {
      body: { content, isPublic, contentType },
    }),
  zoho_desk_update_ticket: ({ ticketId, ...fields }) =>
    desk("PATCH", `/tickets/${encodeURIComponent(ticketId)}`, { body: fields }),
  zoho_desk_list_contacts: (a) => desk("GET", "/contacts", { query: { ...a } }),
  zoho_desk_get_contact: ({ id }) => desk("GET", `/contacts/${encodeURIComponent(id)}`),
  zoho_desk_list_departments: () => desk("GET", "/departments"),
  zoho_desk_list_agents: (a) => desk("GET", "/agents", { query: { ...a } }),
};

const server = new Server(
  { name: "zoho-desk-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  const handler = handlers[name];
  if (!handler) {
    return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };
  }
  try {
    const result = await handler(args);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: String(err?.message ?? err) }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[zoho-desk-mcp] connected; region=${ZOHO_REGION} org=${ZOHO_ORG_ID}`);
