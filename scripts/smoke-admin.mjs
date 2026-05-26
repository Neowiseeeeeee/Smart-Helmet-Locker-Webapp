const baseUrl = (process.argv[2] || process.env.SMOKE_BASE_URL || "").replace(/\/$/, "");
const username = process.env.SMOKE_ADMIN_USERNAME || "admin";
const password = process.env.SMOKE_ADMIN_PASSWORD || "admin";

if (!baseUrl) {
  console.error("Usage: node scripts/smoke-admin.mjs <base-url>");
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertHasKeys(value, keys, label) {
  assert(Boolean(value) && typeof value === "object" && !Array.isArray(value), `${label} must be an object`);
  for (const key of keys) {
    assert(key in value, `${label} is missing "${key}"`);
  }
}

function assertOptionalWarnings(value, label) {
  if ("warnings" in value && value.warnings !== undefined) {
    assert(Array.isArray(value.warnings), `${label}.warnings must be an array when present`);
  }
}

async function request(path, options = {}) {
  const { method = "GET", token, body } = options;
  const headers = {
    Accept: "application/json",
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const detail =
      payload && typeof payload === "object" && "message" in payload
        ? payload.message
        : typeof payload === "string" && payload
          ? payload
          : response.statusText;
    throw new Error(`${method} ${path} failed (${response.status}): ${detail}`);
  }

  return payload;
}

async function main() {
  const publicLockers = await request("/api/lockers");
  assert(Array.isArray(publicLockers), "/api/lockers must return an array");

  const lockerDetail = await request("/api/lockers/cleaning/1");
  assertHasKeys(
    lockerDetail,
    ["locker", "amountDue", "amountPaid", "sessionId", "sessionStatus", "service", "availableModes", "requiresManualStart", "requiresHelmetType", "helmetTypes"],
    "/api/lockers/cleaning/1",
  );
  assert(Array.isArray(lockerDetail.availableModes), "/api/lockers/cleaning/1.availableModes must be an array");
  assert(Array.isArray(lockerDetail.helmetTypes), "/api/lockers/cleaning/1.helmetTypes must be an array");

  const login = await request("/api/admin/login", {
    method: "POST",
    body: { username, password },
  });
  assertHasKeys(login, ["token", "username", "expiresAt"], "/api/admin/login");
  assert(typeof login.token === "string" && login.token.length > 20, "admin login token must be a non-empty string");

  const session = await request("/api/admin/session", { token: login.token });
  assertHasKeys(session, ["username"], "/api/admin/session");

  const alerts = await request("/api/alerts", { token: login.token });
  assert(Array.isArray(alerts), "/api/alerts must return an array");

  const dashboard = await request("/api/admin/dashboard", { token: login.token });
  assertHasKeys(
    dashboard,
    ["lockers", "transactions", "metrics", "serviceModeUsage", "securityEvents", "diagnostics"],
    "/api/admin/dashboard",
  );
  assert(Array.isArray(dashboard.lockers), "/api/admin/dashboard.lockers must be an array");
  assert(Array.isArray(dashboard.serviceModeUsage), "/api/admin/dashboard.serviceModeUsage must be an array");
  assertOptionalWarnings(dashboard, "/api/admin/dashboard");

  const analytics = await request("/api/admin/analytics", { token: login.token });
  assertHasKeys(
    analytics,
    ["transactions", "serviceModeUsage", "metrics", "metricsPrevious"],
    "/api/admin/analytics",
  );
  assert(Array.isArray(analytics.transactions), "/api/admin/analytics.transactions must be an array");
  assert(Array.isArray(analytics.serviceModeUsage), "/api/admin/analytics.serviceModeUsage must be an array");
  assertOptionalWarnings(analytics, "/api/admin/analytics");

  const operations = await request("/api/admin/operations", { token: login.token });
  assertHasKeys(operations, ["lockers", "services"], "/api/admin/operations");
  assert(Array.isArray(operations.lockers), "/api/admin/operations.lockers must be an array");
  assert(Array.isArray(operations.services), "/api/admin/operations.services must be an array");

  const maintenance = await request("/api/admin/maintenance", { token: login.token });
  assertHasKeys(maintenance, ["faultLogs", "consumables", "diagnostics", "lockers"], "/api/admin/maintenance");
  assert(Array.isArray(maintenance.faultLogs), "/api/admin/maintenance.faultLogs must be an array");

  const users = await request("/api/admin/users", { token: login.token });
  assertHasKeys(users, ["users", "transactions"], "/api/admin/users");
  assert(Array.isArray(users.users), "/api/admin/users.users must be an array");

  const account = await request("/api/admin/account", { token: login.token });
  assertHasKeys(account, ["accessLogs", "contactInfo", "systemInfo"], "/api/admin/account");

  console.log(`Smoke passed for ${baseUrl}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
