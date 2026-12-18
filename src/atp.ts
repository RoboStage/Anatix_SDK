// ---------------------------------------------------------------------------
// Anatix Telemetry Protocol (ATP 1.0) — lado do navegador.
//
// O robô envia um objeto JSON por linha (docs/ATP.md das bibliotecas
// Anatix_C e Anatix_pybricks, versão 0.2.0). Aqui cada pacote vira os mesmos
// frames do protocolo v1 (mais alguns novos), para que gráficos, painel,
// tabelas e o banco funcionem igual nos dois protocolos:
//
//   hello      → H (protocol: "atp")
//   schema     → D (uma por variável)
//   metadata   → X (uma por chave)
//   telemetry  → V (números e booleanos) e S (textos)
//   event      → E (com nível) e, se o nível for "state", também S
//   heartbeat  → L (loop, RAM, descartes, buffer) e T (seções)
//   session_*  → SS / SE
//   pong       → nenhum frame (só a latência, em lib/health.ts)
// ---------------------------------------------------------------------------

import type {
  AnatixEventLevel,
  AnatixFrame,
  AnatixProtocol,
  AnatixSessionResult,
} from "./types";
import { ANATIX_EVENT_LEVELS, ANATIX_SESSION_RESULTS } from "./types";
import { parseAnatixLine } from "./protocol";

export const ATP_VERSION_PREFIX = "atp/1.";
export const ATP_MAX_LINE = 4096;

export const ATP_TYPES = [
  "hello",
  "schema",
  "metadata",
  "telemetry",
  "event",
  "session_start",
  "session_end",
  "heartbeat",
  "ping",
  "pong",
] as const;
export type AtpType = (typeof ATP_TYPES)[number];

export interface AtpPacket {
  protocol: string;
  type: AtpType;
  deviceId: string;
  sessionId?: string;
  sequence: number;
  timestamp: number;
  [key: string]: unknown;
}

/** Resultado da leitura de uma linha, nos dois protocolos. */
export type AnatixLine =
  | { kind: "v1"; frame: AnatixFrame }
  | { kind: "atp"; packet: AtpPacket }
  | { kind: "console"; text: string }
  | { kind: "invalid"; raw: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

/** Valida um pacote ATP. Retorna null se não for um pacote ATP 1.x válido. */
export function parseAtpPacket(line: string): AtpPacket | null {
  if (line.length > ATP_MAX_LINE) return null;
  let p: unknown;
  try {
    p = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObj(p)) return null;
  if (typeof p.protocol !== "string" || !p.protocol.startsWith(ATP_VERSION_PREFIX)) return null;
  if (!(ATP_TYPES as readonly unknown[]).includes(p.type)) return null;
  if (!Number.isInteger(p.sequence) || !Number.isInteger(p.timestamp)) return null;
  if ((p.type === "telemetry" || p.type === "metadata") && !isObj(p.data)) return null;
  return p as AtpPacket;
}

/** Lê uma linha da serial/stdout: ATP (JSON), v1 ($ANX), console ou inválida. */
export function parseAnyLine(rawLine: string): AnatixLine | null {
  const line = rawLine.replace(/\r$/, "");
  if (!line.trim()) return null;
  if (line.startsWith("{")) {
    const packet = parseAtpPacket(line);
    return packet ? { kind: "atp", packet } : { kind: "invalid", raw: line.slice(0, 200) };
  }
  const v1 = parseAnatixLine(line);
  if (!v1) return null;
  if (v1.kind === "frame") return { kind: "v1", frame: v1.frame };
  return v1;
}

function level(v: unknown): AnatixEventLevel {
  return (ANATIX_EVENT_LEVELS as unknown[]).includes(v) ? (v as AnatixEventLevel) : "info";
}

function result(v: unknown): AnatixSessionResult {
  return (ANATIX_SESSION_RESULTS as unknown[]).includes(v) ? (v as AnatixSessionResult) : "not_evaluated";
}

/** Converte um pacote ATP nos frames equivalentes (sem efeitos colaterais). */
export function atpToFrames(p: AtpPacket): AnatixFrame[] {
  const t = p.timestamp;
  switch (p.type) {
    case "hello":
      return [
        {
          k: "H",
          t,
          version: 1,
          protocol: "atp",
          robot: str(p.deviceId, 80),
          board: str(p.board, 80),
          periodMs: Number.isFinite(num(p.heartbeatMs)) ? num(p.heartbeatMs) : 250,
          sdk: str(p.sdk, 80) || undefined,
          telemetryHz: Number.isFinite(num(p.telemetryHz)) ? num(p.telemetryHz) : undefined,
          buffer: Number.isFinite(num(p.buffer)) ? num(p.buffer) : undefined,
        },
      ];

    case "schema": {
      const vars = Array.isArray(p.variables) ? p.variables : [];
      return vars.flatMap((v): AnatixFrame[] => {
        if (!isObj(v) || typeof v.key !== "string" || !v.key) return [];
        const type = v.type === "boolean" || v.type === "string" ? v.type : "number";
        return [{ k: "D", t, key: str(v.key, 80), label: str(v.label, 120), type, unit: str(v.unit, 20), group: str(v.group, 60) }];
      });
    }

    case "metadata":
      return Object.entries(p.data as Record<string, unknown>).flatMap(([key, value]): AnatixFrame[] =>
        key ? [{ k: "X", t, key: key.slice(0, 60), value: typeof value === "string" ? value.slice(0, 200) : String(value ?? "") }] : [],
      );

    case "telemetry":
      return Object.entries(p.data as Record<string, unknown>).flatMap(([name, value]): AnatixFrame[] => {
        if (!name) return [];
        if (typeof value === "number") return Number.isFinite(value) ? [{ k: "V", t, name, value }] : [];
        if (typeof value === "boolean") return [{ k: "V", t, name, value: value ? 1 : 0 }];
        if (typeof value === "string") return [{ k: "S", t, machine: name, state: value.slice(0, 200) }];
        return []; // null = valor não finito no robô
      });

    case "event": {
      const lv = level(p.level);
      const name = str(p.name, 80);
      const message = str(p.message, 200);
      const value = p.value;
      const frame: AnatixFrame = {
        k: "E",
        t,
        name: name || (message ? message.slice(0, 80) : lv),
        data: typeof value === "number" && Number.isFinite(value) ? value : 0,
        level: lv,
        ...(message ? { message } : {}),
        ...(typeof value === "string" ? { text: value.slice(0, 200) } : {}),
      };
      if (lv === "state" && name && typeof value === "string") {
        return [frame, { k: "S", t, machine: name, state: value.slice(0, 200) }];
      }
      return [frame];
    }

    case "heartbeat": {
      const out: AnatixFrame[] = [];
      const loop = isObj(p.loop) ? p.loop : null;
      if (loop) {
        const buf = isObj(p.buffer) ? p.buffer : {};
        out.push({
          k: "L",
          t,
          lps: num(loop.hz),
          avgUs: num(loop.avgUs),
          maxUs: num(loop.maxUs),
          freeRam: Number.isFinite(num(p.ram)) ? num(p.ram) : -1,
          dropped: Number.isFinite(num(p.drops)) ? num(p.drops) : 0,
          ...(Number.isFinite(num(buf.used)) ? { bufUsed: num(buf.used) } : {}),
          ...(Number.isFinite(num(buf.peak)) ? { bufPeak: num(buf.peak) } : {}),
          ...(Number.isFinite(num(buf.size)) ? { bufSize: num(buf.size) } : {}),
        });
      }
      if (isObj(p.sections)) {
        for (const [section, s] of Object.entries(p.sections)) {
          if (!isObj(s)) continue;
          out.push({ k: "T", t, section: section.slice(0, 80), runs: num(s.count), avgUs: num(s.avgUs), maxUs: num(s.maxUs) });
        }
      }
      return out;
    }

    case "session_start":
      return [{ k: "SS", t, sessionId: str(p.sessionId, 40), name: str(p.name, 120) }];

    case "session_end":
      return [
        {
          k: "SE",
          t,
          sessionId: str(p.sessionId, 40),
          result: result(p.result),
          duration: Number.isFinite(num(p.duration)) ? num(p.duration) : 0,
          samples: Number.isFinite(num(p.samples)) ? num(p.samples) : 0,
          events: Number.isFinite(num(p.events)) ? num(p.events) : 0,
        },
      ];

    default:
      return []; // ping/pong
  }
}

// ---------------------------------------------------------------------------
// Comandos do computador para o robô (texto curto, uma linha cada).
// ---------------------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

export function anatixCommands(protocol: AnatixProtocol) {
  const p = protocol === "atp" ? "ATP" : "ANX";
  return {
    /** ATP: `ATP PING <id>` (o robô responde pong com o mesmo id). */
    ping: (id?: number) => (protocol === "atp" && id !== undefined ? `ATP PING ${id}` : `${p} PING`),
    hello: `${p} HELLO`,
    stop: `${p} STOP`,
    reset: `${p} RESET`,
    rate: (ms: number) => `${p} RATE ${clamp(ms, 20, 10000)}`,
    /** Só Pybricks: banda máxima da telemetria em bytes/s. */
    bandwidth: (bytesPerS: number) => `${p} BW ${clamp(bytesPerS, 200, 100000)}`,
    /** Só ATP: lotes de telemetria por segundo. */
    hz: (hz: number) => `ATP HZ ${clamp(hz, 1, 100)}`,
  };
}

export type AnatixCommandSet = ReturnType<typeof anatixCommands>;
