import test from "node:test";
import assert from "node:assert/strict";
import {
  createServer,
  isSimulationMode,
  locoNetDetailsFromPayloads,
  restartViaJmriApi,
} from "../server.js";

test("serves the status page", async (t) => {
  const server = createServer().listen(0);
  t.after(() => server.close());

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/`);

  assert.equal(response.status, 200);
  assert.match(await response.text(), /Signal box/);
});

test("rejects unsupported methods", async (t) => {
  const server = createServer().listen(0);
  t.after(() => server.close());

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/status`, { method: "PUT" });

  assert.equal(response.status, 405);
  assert.deepEqual(await response.json(), { error: "Method not allowed." });
});

test("recognises simulation mode from JMRI details", () => {
  assert.equal(isSimulationMode("simulation", "reachable"), true);
  assert.equal(isSimulationMode("normal", "connected"), false);
});

test("detects a LocoNet simulator from JMRI connection configuration", () => {
  const locoNet = locoNetDetailsFromPayloads([
    {
      type: "systemConnection",
      data: {
        name: "LocoNet",
        mfg: "Digitrax",
        description: "LocoNet: using LocoNet Simulator on (none)",
        connectionType: "jmri.jmrix.loconet.simulator.ConnectionConfig",
      },
    },
  ]);

  assert.equal(locoNet.name, "LocoNet");
  assert.equal(locoNet.simulation, true);
});

test("does not mistake a real LocoNet connection for a simulator", () => {
  const locoNet = locoNetDetailsFromPayloads([
    {
      type: "systemConnection",
      data: {
        name: "LocoNet",
        mfg: "Digitrax",
        description: "LocoNet over TCP",
        connectionType: "jmri.jmrix.loconet.loconetovertcp.ConnectionConfig",
      },
    },
  ]);

  assert.equal(locoNet.simulation, false);
});

test("restarts JMRI through its authenticated JSON API", async () => {
  const requests = [];
  const sendRequest = async (pathname, options) => {
    requests.push({ pathname, options });
    return pathname === "/json/sessionLogin/dashboard"
      ? { ok: true, status: 200, data: { data: { authenticationToken: "session-token" } } }
      : { ok: true, status: 200, data: { data: { restartRequired: true } } };
  };

  const result = await restartViaJmriApi("dashboard", "secret", sendRequest);

  assert.equal(result.ok, true);
  assert.equal(requests[0].pathname, "/json/sessionLogin/dashboard");
  assert.deepEqual(requests[0].options.body, { password: "secret" });
  assert.equal(requests[1].pathname, "/json/restart/dashboard");
  assert.deepEqual(requests[1].options.body, { token: "session-token" });
});

test("reports missing permission for a JMRI API restart", async () => {
  const sendRequest = async (pathname) => {
    if (pathname === "/json/sessionLogin/dashboard") {
      return { ok: true, status: 200, data: { data: { authenticationToken: "session-token" } } };
    }
    if (pathname === "/json/restart/dashboard") return { ok: false, status: 403, data: null };
    return { ok: true, status: 200, data: null };
  };

  const result = await restartViaJmriApi("dashboard", "secret", sendRequest);

  assert.equal(result.ok, false);
  assert.match(result.message, /Restart JMRI remotely/);
});
