import test from "node:test";
import assert from "node:assert/strict";
import { createServer, isSimulationMode } from "../server.js";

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
