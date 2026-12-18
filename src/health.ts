// ---------------------------------------------------------------------------
// Connection Health — qualidade da comunicação robô ↔ Anatix.
//
// Separa falhas de comunicação (pacotes perdidos ou duplicados, latência,
// silêncio) das falhas do robô (descartes por falta de banda, reinício).
// Com o ATP, toda perda é detectável: o robô incrementa `sequence` até nos
// pacotes que ele mesmo descarta. No v1 só há o contador de descartes (L).
// ---------------------------------------------------------------------------

import type { AnatixFrame, AnatixHealthSummary, AnatixProtocol } from "./types";
import type { AtpPacket } from "./atp";

export type HealthStatus = "ok" | "gap" | "duplicate" | "restart";

export interface HealthFeed {
  status: HealthStatus;
  /** Lacuna: pacotes perdidos entre `from` e `to` (ms do robô). */
  gap?: { from: number; to: number; lost: number };
}

const TEL_WINDOW_MS = 2000;
const MAX_PINGS = 32;

export class ConnectionHealth {
  protocol: AnatixProtocol = "v1";
  received = 0;
  lost = 0;
  duplicates = 0;
  invalid = 0;
  robotDrops = 0;
  restarts = 0;
  gaps = 0;
  latencyMs: number | null = null;
  latencyAvgMs: number | null = null;
  heartbeatMs = 250;
  declaredHz: number | null = null;
  bufferUsed: number | null = null;
  bufferPeak: number | null = null;
  bufferSize: number | null = null;
  lastPacketAt: number | null = null;
  version = 0;

  private lastSeq: number | null = null;
  private lastTs: number | null = null;
  private pings = new Map<number, number>();
  private telTimes: number[] = [];

  constructor(private readonly now: () => number = () => Date.now()) {}

  reset(protocol: AnatixProtocol = this.protocol) {
    const now = this.now;
    const v = this.version + 1;
    Object.assign(this, new ConnectionHealth(now));
    this.protocol = protocol;
    this.version = v;
  }

  /** Um `ATP PING <id>` foi enviado (para medir a latência no pong). */
  pingSent(id: number) {
    this.pings.set(id, this.now());
    if (this.pings.size > MAX_PINGS) {
      const first = this.pings.keys().next().value;
      if (first !== undefined) this.pings.delete(first);
    }
  }

  noteInvalid() {
    this.invalid++;
    this.version++;
  }

  /** Registra um pacote ATP. */
  feedAtp(p: AtpPacket): HealthFeed {
    this.version++;
    this.protocol = "atp";
    this.lastPacketAt = this.now();
    const { sequence: seq, timestamp: ts } = p;
    let feed: HealthFeed = { status: "ok" };

    if (p.type === "hello") {
      if (typeof p.heartbeatMs === "number") this.heartbeatMs = p.heartbeatMs;
      if (typeof p.telemetryHz === "number") this.declaredHz = p.telemetryHz;
      if (typeof p.buffer === "number") this.bufferSize = p.buffer;
      if (this.lastTs !== null && ts < this.lastTs) {
        this.restarts++;
        feed = { status: "restart" };
      }
      this.lastSeq = null; // a sequência recomeça a cada conexão
      this.telTimes = [];
    } else if (this.lastTs !== null && ts + 1000 < this.lastTs) {
      this.restarts++;
      this.lastSeq = null;
      this.telTimes = [];
      feed = { status: "restart" };
    }

    if (this.lastSeq !== null && feed.status === "ok") {
      if (seq === this.lastSeq || (seq < this.lastSeq && seq >= this.lastSeq - 64)) {
        this.duplicates++;
        return { status: "duplicate" };
      }
      if (seq > this.lastSeq + 1) {
        const lost = seq - this.lastSeq - 1;
        this.lost += lost;
        this.gaps++;
        feed = { status: "gap", gap: { from: this.lastTs ?? ts, to: ts, lost } };
      }
    }
    this.lastSeq = seq;
    this.lastTs = ts;
    this.received++;

    switch (p.type) {
      case "pong": {
        const t0 = typeof p.id === "number" ? this.pings.get(p.id) : undefined;
        if (t0 !== undefined && typeof p.id === "number") {
          this.pings.delete(p.id);
          const ms = Math.max(0, this.now() - t0);
          this.latencyMs = ms;
          this.latencyAvgMs = this.latencyAvgMs === null ? ms : 0.8 * this.latencyAvgMs + 0.2 * ms;
        }
        break;
      }
      case "heartbeat": {
        if (typeof p.drops === "number" && Number.isFinite(p.drops)) this.robotDrops += p.drops;
        const buf = p.buffer as Record<string, unknown> | undefined;
        if (buf && typeof buf === "object") {
          if (typeof buf.used === "number") this.bufferUsed = buf.used;
          if (typeof buf.peak === "number") this.bufferPeak = Math.max(this.bufferPeak ?? 0, buf.peak);
          if (typeof buf.size === "number") this.bufferSize = buf.size;
        }
        break;
      }
      case "telemetry":
        this.telTimes.push(ts);
        while (this.telTimes.length && ts - this.telTimes[0] > TEL_WINDOW_MS) this.telTimes.shift();
        break;
    }
    return feed;
  }

  /** Registra um frame do protocolo v1 (só há descartes e reinício). */
  feedV1(frame: AnatixFrame) {
    this.version++;
    this.protocol = "v1";
    this.lastPacketAt = this.now();
    this.received++;
    if (frame.k === "H") {
      this.heartbeatMs = frame.periodMs || this.heartbeatMs;
      this.lastTs = null;
      return;
    }
    if (this.lastTs !== null && frame.t + 1000 < this.lastTs) this.restarts++;
    this.lastTs = frame.t;
    if (frame.k === "L" && Number.isFinite(frame.dropped)) this.robotDrops += frame.dropped;
  }

  /** Lotes de telemetria por segundo nos últimos 2 s (relógio do robô). */
  get telemetryHz(): number | null {
    if (this.telTimes.length < 2) return null;
    const span = this.telTimes[this.telTimes.length - 1] - this.telTimes[0];
    return span > 0 ? ((this.telTimes.length - 1) * 1000) / span : null;
  }

  lossRatio() {
    const total = this.received + this.lost;
    return total ? this.lost / total : 0;
  }

  /** Nada chega há mais de 3 heartbeats: robô travado ou conexão caída. */
  silent() {
    if (this.lastPacketAt === null) return false;
    return this.now() - this.lastPacketAt > 3 * Math.max(this.heartbeatMs, 100);
  }

  summary(): AnatixHealthSummary {
    const round = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
    return {
      protocol: this.protocol,
      received: this.received,
      lost: this.lost,
      duplicates: this.duplicates,
      invalid: this.invalid,
      robotDrops: this.robotDrops,
      latencyMs: round(this.latencyAvgMs),
      telemetryHz: round(this.telemetryHz),
      gaps: this.gaps,
      restarts: this.restarts,
      bufferPeak: this.bufferPeak,
      bufferSize: this.bufferSize,
    };
  }
}
