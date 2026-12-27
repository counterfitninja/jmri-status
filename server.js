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

async function fetchJmri(pathname, timeoutMs = 5_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(normaliseUrl(config.jmriBaseUrl, pathname), {
      signal: controller.signal,
      headers: { Accept: "application/json, text/plain, */*" },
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

export function isSimulationMode(mode, connection) {
  return [mode, connection]
    .filter((value) => typeof value === "string")
    .some((value) => /simulation|simulator|virtual|dummy/i.test(value));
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

  return {
    checkedAt,
    jmriReachable: health.ok,
    connection: details.connection ?? (health.ok ? "reachable" : "unreachable"),
    mode: details.mode ?? config.jmriMode ?? "unknown",
    simulation: isSimulationMode(details.mode ?? config.jmriMode, details.connection),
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

async function restartJmri() {
  if (!config.restartCommand) {
    return {
      ok: false,
      configured: false,
      message: "Restart is not configured yet. Ask the installer to add JMRI_RESTART_COMMAND.",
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
