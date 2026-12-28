import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(projectRoot, "public");

const config = {
  port: Number.parseInt(process.env.PORT ?? "3000", 10),
  jmriBaseUrl: process.env.JMRI_BASE_URL ?? "http://127.0.0.1:12080",
  jmriHealthPath: process.env.JMRI_HEALTH_PATH ?? "/json/hello",
  jmriStatusPath: process.env.JMRI_STATUS_PATH ?? "",
  jmriMode: process.env.JMRI_MODE ?? "",
  jmriConnectionUrl: process.env.JMRI_CONNECTION_URL ?? "",
  jmriApiUsername: process.env.JMRI_API_USERNAME ?? "",
  jmriApiPassword: process.env.JMRI_API_PASSWORD ?? "",
  restartCommand: process.env.JMRI_RESTART_COMMAND ?? "",
  restartArgs: parseJsonArray(process.env.JMRI_RESTART_ARGS),
  restartTimeoutMs: 15_000,
};

function parseJsonArray(value) {
  if (!value) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function normaliseUrl(baseUrl, requestPath = "") {
  const url = new URL(baseUrl);
  if (requestPath) {
    url.pathname = requestPath.startsWith("/") ? requestPath : `/${requestPath}`;
  }
  return url;
}

function sendJson(response, statusCode, body) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function sendText(response, statusCode, body, contentType = "text/plain; charset=utf-8") {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function readRequestBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchJmri(pathname, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 5_000);
  const headers = { Accept: "application/json, text/plain, */*" };
  if (options.body) headers["Content-Type"] = "application/json";

  try {
    const response = await fetch(normaliseUrl(config.jmriBaseUrl, pathname), {
      method: options.method ?? "GET",
      signal: controller.signal,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    let data = null;

    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }

    return { ok: response.ok, status: response.status, text, data };
  } finally {
    clearTimeout(timeout);
  }
}

function statusFromPayload(payload) {
  if (!payload || typeof payload !== "object") return {};

  const source = payload.data && typeof payload.data === "object" ? payload.data : payload;
  const mode = source.mode ?? source.jmriMode ?? source.operatingMode;
  const connection = source.connection ?? source.connectionState ?? source.jmriConnection;

  return {
    mode: typeof mode === "string" ? mode : undefined,
    connection: typeof connection === "string" ? connection : undefined,
  };
}

export function isSimulationMode(...values) {
  return values.flat(Infinity)
    .filter((value) => typeof value === "string")
    .some((value) => /simulation|simulator|virtual|dummy/i.test(value));
}

function recordsFromPayload(payload) {
  const messages = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : [payload];

  return messages
    .filter((message) => message && typeof message === "object")
    .map((message) => {
      const data = message.data && typeof message.data === "object" && !Array.isArray(message.data)
        ? message.data
        : message;
      return { ...data, messageType: message.type };
    });
}

export function locoNetDetailsFromPayloads(systemConnectionsPayload, powerPayload) {
  const systemConnections = recordsFromPayload(systemConnectionsPayload).filter((record) =>
    /loconet|digitrax/i.test(`${record.name ?? ""} ${record.mfg ?? ""} ${record.description ?? ""} ${record.connectionType ?? ""}`));
  const powers = recordsFromPayload(powerPayload).filter((record) =>
    /loconet|digitrax/i.test(`${record.name ?? ""} ${record.prefix ?? ""}`));
  const records = systemConnections.length ? systemConnections : powers;
  const names = [...new Set(records.map((record) => record.name).filter((name) => typeof name === "string" && name))];
  const types = [...new Set(records
    .map((record) => record.description ?? record.connectionType ?? record.mfg)
    .filter((type) => typeof type === "string" && type))];

  return {
    name: names.join(", ") || null,
    type: types.join(", ") || null,
    simulation: records.some((record) => isSimulationMode(
      record.name,
      record.description,
      record.connectionType,
    )),
  };
}

async function getStatus() {
  const checkedAt = new Date().toISOString();
  let health;

  try {
    health = await fetchJmri(config.jmriHealthPath);
    if (!health.ok && config.jmriHealthPath !== "/") {
      health = await fetchJmri("/");
    }
  } catch (error) {
    return {
      checkedAt,
      jmriReachable: false,
      connection: "unreachable",
      mode: "unknown",
      restartConfigured: Boolean(
        (config.jmriApiUsername && config.jmriApiPassword) || config.restartCommand,
      ),
      jmriUrl: config.jmriBaseUrl,
      error: error.name === "AbortError" ? "JMRI did not answer in time." : "JMRI could not be reached.",
    };
  }

  let details = statusFromPayload(health);
  if (config.jmriStatusPath) {
    try {
      details = { ...details, ...statusFromPayload(await fetchJmri(config.jmriStatusPath)) };
    } catch {
      // The main health check is still useful when an optional status endpoint is unavailable.
    }
  }

  let locoNet = { name: null, type: null, simulation: false };
  if (health.ok) {
    const [systemConnections, powers] = await Promise.all([
      fetchJmri("/json/systemConnection").catch(() => null),
      fetchJmri("/json/power").catch(() => null),
    ]);
    locoNet = locoNetDetailsFromPayloads(
      systemConnections?.ok ? systemConnections.data : null,
      powers?.ok ? powers.data : null,
    );
  }

  const simulation = isSimulationMode(
    details.mode ?? config.jmriMode,
    details.connection,
    locoNet.name,
    locoNet.type,
  ) || locoNet.simulation;

  return {
    checkedAt,
    jmriReachable: health.ok,
    connection: details.connection ?? (health.ok ? "reachable" : "unreachable"),
    mode: details.mode ?? config.jmriMode ?? "unknown",
    simulation,
    locoNet,
    restartConfigured: Boolean(
      (config.jmriApiUsername && config.jmriApiPassword) || config.restartCommand,
    ),
    jmriUrl: config.jmriBaseUrl,
    error: health.ok ? null : `JMRI answered with HTTP ${health.status}.`,
  };
}

async function reconnectJmri() {
  if (!config.jmriConnectionUrl) {
    return {
      ok: true,
      message: "The railway was checked again. If YAMORC is on, restart JMRI next.",
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.restartTimeoutMs);
  try {
    const response = await fetch(config.jmriConnectionUrl, {
      method: "POST",
      signal: controller.signal,
      headers: { Accept: "application/json, text/plain, */*" },
    });
    return {
      ok: response.ok,
      message: response.ok ? "JMRI was asked to reconnect." : `JMRI did not reconnect (HTTP ${response.status}).`,
    };
  } catch (error) {
    return {
      ok: false,
      message: error.name === "AbortError" ? "The reconnect request took too long." : "The reconnect request failed.",
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function restartViaJmriApi(username, password, sendRequest = fetchJmri) {
  let token;
  let restartAccepted = false;
  try {
    const login = await sendRequest(`/json/sessionLogin/${encodeURIComponent(username)}`, {
      method: "POST",
      body: { password },
      timeoutMs: config.restartTimeoutMs,
    });
    if (!login.ok) {
      const message = login.status === 401
        ? "JMRI rejected the dashboard login. Check JMRI_API_USERNAME and JMRI_API_PASSWORD."
        : "JMRI login failed. Check that remote permissions are enabled and the dashboard account can log in.";
      return { ok: false, configured: true, message };
    }

    token = login.data?.data?.authenticationToken ?? login.data?.authenticationToken;
    if (typeof token !== "string" || !token) {
      return { ok: false, configured: true, message: "JMRI did not return an API login token." };
    }

    const restart = await sendRequest(`/json/restart/${encodeURIComponent(username)}`, {
      method: "POST",
      body: { token },
      timeoutMs: config.restartTimeoutMs,
    });
    if (!restart.ok) {
      const message = restart.status === 403
        ? "JMRI denied the restart. Grant this account the “Restart JMRI remotely” permission."
        : `JMRI could not be restarted (HTTP ${restart.status}).`;
      return { ok: false, configured: true, message };
    }

    restartAccepted = true;
    return { ok: true, configured: true, message: "JMRI is restarting. Check again in a few seconds." };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      message: error.name === "AbortError" ? "The JMRI restart request took too long." : "The JMRI restart request failed.",
    };
  } finally {
    if (token && !restartAccepted) {
      try {
        const logout = await sendRequest(`/json/sessionLogout/${encodeURIComponent(username)}`, {
          method: "POST",
          body: { token },
          timeoutMs: config.restartTimeoutMs,
        });
        if (!logout.ok) console.warn(`Could not close JMRI API session (HTTP ${logout.status}).`);
      } catch (error) {
        console.warn("Could not close JMRI API session.", error.message);
      }
    }
  }
}

async function restartJmri() {
  if (config.jmriApiUsername && config.jmriApiPassword) {
    return restartViaJmriApi(config.jmriApiUsername, config.jmriApiPassword);
  }

  if (!config.restartCommand) {
    return {
      ok: false,
      configured: false,
      message: "Restart is not configured. Set JMRI API credentials and grant remote restart permission in JMRI.",
    };
  }

  try {
    await execFileAsync(config.restartCommand, config.restartArgs, {
      timeout: config.restartTimeoutMs,
      windowsHide: true,
    });
    return { ok: true, configured: true, message: "JMRI is restarting. Check again in a few seconds." };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      message: error.killed ? "The JMRI restart took too long." : "JMRI could not be restarted.",
    };
  }
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

async function serveStatic(response, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(publicRoot, `.${requestedPath}`);
  if (!filePath.startsWith(`${publicRoot}${path.sep}`)) {
    sendText(response, 404, "Not found");
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    const extension = path.extname(filePath);
    response.writeHead(200, {
      "Content-Type": contentTypes[extension] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
      "Content-Length": file.length,
    });
    response.end(file);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendText(response, 404, "Not found");
      return;
    }
    sendText(response, 500, "Could not read the requested file.");
  }
}

export function createServer() {
  return http.createServer(async (request, response) => {
    const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

    if (request.method === "GET" && requestUrl.pathname === "/api/status") {
      sendJson(response, 200, await getStatus());
      return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/reconnect") {
      await readRequestBody(request);
      sendJson(response, 200, await reconnectJmri());
      return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/restart-jmri") {
      await readRequestBody(request);
      sendJson(response, 200, await restartJmri());
      return;
    }

    if (request.method === "GET") {
      await serveStatic(response, requestUrl.pathname);
      return;
    }

    sendJson(response, 405, { error: "Method not allowed." });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer().listen(config.port, "0.0.0.0", () => {
    console.log(`JMRI Status listening on http://0.0.0.0:${config.port}`);
  });
}
