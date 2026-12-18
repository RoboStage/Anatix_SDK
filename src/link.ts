// ---------------------------------------------------------------------------
// Negociação de protocolo e leitura das linhas do robô, comum à conexão
// Serial (Arduino) e à Pybricks (LEGO).
//
// O computador escolhe o protocolo pelo PING que envia:
//   ATP PING <id>  → ATP 1.0 (bibliotecas Anatix 0.2.0 ou mais novas)
//   ANX PING       → protocolo v1 (todas as versões)
// Em "auto", começamos pelo ATP. Uma biblioteca antiga ignora o ATP PING;
// se nada chegar em ATP_FALLBACK_MS, passamos a mandar ANX PING.
// ---------------------------------------------------------------------------

import type { AnatixFrame, AnatixProtocol, AnatixProtocolPreference } from "./types";
import { anatixCommands, atpToFrames, parseAnyLine, type AnatixCommandSet } from "./atp";
import { ConnectionHealth } from "./health";

/** Sem resposta ao ATP por esse tempo → tenta o v1 (Uno reinicia ao abrir a porta). */
export const ATP_FALLBACK_MS = 3500;

export interface LineResult {
  frames: AnatixFrame[];
  /** Frame H recebido nesta linha (conexão confirmada). */
  hello: Extract<AnatixFrame, { k: "H" }> | null;
  console?: string;
  invalid?: string;
  /** Linha válida do Anatix (qualquer protocolo). */
  valid: boolean;
}

export class AnatixLink {
  protocol: AnatixProtocol;
  readonly health: ConnectionHealth;
  private pingId = 0;
  private startedAt = 0;
  private fellBack = false;

  constructor(
    public preference: AnatixProtocolPreference = "auto",
    now: () => number = () => Date.now(),
  ) {
    this.health = new ConnectionHealth(now);
    this.protocol = preference === "v1" ? "v1" : "atp";
  }

  /** Começo de uma tentativa de conexão (porta aberta / programa iniciado). */
  start(now: number, preference: AnatixProtocolPreference = this.preference) {
    this.preference = preference;
    this.protocol = this.preference === "v1" ? "v1" : "atp";
    this.startedAt = now;
    this.fellBack = false;
    this.health.reset(this.protocol);
  }

  get commands(): AnatixCommandSet {
    return anatixCommands(this.protocol);
  }

  get fellBackToV1() {
    return this.fellBack;
  }

  /** Próximo PING; no ATP registra o id para medir a latência. */
  nextPing(): string {
    if (this.protocol !== "atp") return this.commands.ping();
    this.pingId = (this.pingId % 2147483646) + 1;
    this.health.pingSent(this.pingId);
    return this.commands.ping(this.pingId);
  }

  /** Em "auto", troca para o v1 se o robô não respondeu ao ATP. */
  maybeFallback(now: number, sawValid: boolean): boolean {
    if (this.preference !== "auto" || this.protocol !== "atp" || sawValid) return false;
    if (now - this.startedAt < ATP_FALLBACK_MS) return false;
    this.protocol = "v1";
    this.fellBack = true;
    this.health.reset("v1");
    return true;
  }

  handleLine(line: string): LineResult {
    const parsed = parseAnyLine(line);
    if (!parsed) return { frames: [], hello: null, valid: false };
    if (parsed.kind === "console") return { frames: [], hello: null, console: parsed.text, valid: false };
    if (parsed.kind === "invalid") {
      this.health.noteInvalid();
      return { frames: [], hello: null, invalid: parsed.raw, valid: false };
    }

    if (parsed.kind === "v1") {
      // O robô está no v1 (ex.: transmite sem handshake): os comandos seguem o v1.
      if (this.protocol !== "v1" && this.preference !== "atp") this.protocol = "v1";
      this.health.feedV1(parsed.frame);
      return { frames: [parsed.frame], hello: parsed.frame.k === "H" ? parsed.frame : null, valid: true };
    }

    this.protocol = "atp";
    const feed = this.health.feedAtp(parsed.packet);
    if (feed.status === "duplicate") return { frames: [], hello: null, valid: true };
    const frames = atpToFrames(parsed.packet);
    if (feed.gap) frames.unshift({ k: "G", t: feed.gap.to, from: feed.gap.from, lost: feed.gap.lost });
    const hello = frames.find((f): f is Extract<AnatixFrame, { k: "H" }> => f.k === "H") ?? null;
    return { frames, hello, valid: true };
  }
}
