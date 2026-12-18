// Teste do SDK compilado (npm test). Usa só node:test, sem dependências.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnatixLink, AnatixStore, anatixCommands, computeIndicators, improvement, parseAnyLine } = require("../dist");

const env = (type, sequence, timestamp, extra = {}) =>
  JSON.stringify({ protocol: "atp/1.0", type, deviceId: "Robo-1", sequence, timestamp, ...extra });

test("lê ATP, detecta lacuna e alimenta a store", () => {
  const link = new AnatixLink("atp");
  link.start(0);
  const store = new AnatixStore();
  const lines = [
    env("hello", 0, 10, { board: "esp32", sdk: "anatix-arduino/0.2.0", heartbeatMs: 250, telemetryHz: 20 }),
    env("session_start", 1, 20, { sessionId: "S1", name: "Corrida" }),
    env("telemetry", 2, 100, { data: { "line.error": 8, "line.found": true, "state": "SEGUINDO" } }),
    env("event", 3, 150, { level: "warning", message: "linha perdida" }),
    env("telemetry", 6, 300, { data: { "line.error": 1 } }),
    env("session_end", 7, 400, { sessionId: "S1", result: "success", duration: 380 }),
  ];
  for (const l of lines) for (const f of link.handleLine(l).frames) store.add(f);

  assert.equal(link.protocol, "atp");
  assert.equal(link.health.summary().lost, 2);
  assert.equal(store.lastRobotSession.result, "success");
  assert.equal(store.levelCounts.get("warning"), 1);
  assert.deepEqual(store.gaps.length, 1);
});

test("aceita v1 e devolve comandos no formato do protocolo", () => {
  const body = "ANX,V,120,line.error,4.5";
  let ck = 0;
  for (const c of body) ck ^= c.charCodeAt(0);
  const line = `$${body}*${ck.toString(16).toUpperCase().padStart(2, "0")}`;
  assert.equal(parseAnyLine(line).kind, "v1");
  assert.equal(parseAnyLine("olá do robô").kind, "console");
  assert.equal(anatixCommands("atp").ping(7), "ATP PING 7");
  assert.equal(anatixCommands("v1").stop, "ANX STOP");
});

test("cai para v1 quando o robô não responde em ATP", () => {
  const link = new AnatixLink("auto");
  link.start(0);
  assert.equal(link.maybeFallback(1000, false), false);
  assert.equal(link.maybeFallback(4000, false), true);
  assert.equal(link.protocol, "v1");
});

test("Compare: indicadores e % de melhoria do exemplo da spec", () => {
  const ind = computeIndicators([0, 1, 2, 3], [4, -2, 1, 0], { asError: true, target: 0, tolerance: 1 }, 0);
  assert.equal(ind.mae, 1.75);
  assert.equal(ind.maxError, 4);
  assert.ok(Math.abs(improvement(4.45, 12.55, true) - 64.54) < 0.01);
});
