// ---------------------------------------------------------------------------
// Tipos do Anatix. O robô fala dois protocolos (o computador escolhe):
//  - v1, texto `$ANX,...*CK` (docs/PROTOCOLO.md das bibliotecas);
//  - ATP 1.0, um JSON por linha (docs/ATP.md das bibliotecas, Anatix v1.1).
// Os pacotes ATP são convertidos nos mesmos frames abaixo (lib/atp.ts), então
// gráficos, painel, tabelas e banco funcionam igual para os dois.
// ---------------------------------------------------------------------------

export type AnatixProtocol = "v1" | "atp";

/** Níveis de evento da Event Timeline (ATP). */
export type AnatixEventLevel =
  | "info"
  | "state"
  | "warning"
  | "error"
  | "decision"
  | "action"
  | "success"
  | "marker";

export const ANATIX_EVENT_LEVELS: AnatixEventLevel[] = [
  "info",
  "state",
  "warning",
  "error",
  "decision",
  "action",
  "success",
  "marker",
];

/** Resultado de uma sessão (Session Recorder). */
export type AnatixSessionResult = "success" | "failure" | "partial" | "not_evaluated";

export const ANATIX_SESSION_RESULTS: AnatixSessionResult[] = ["success", "failure", "partial", "not_evaluated"];

export type AnatixFrame =
  | {
      k: "H";
      t: number;
      version: number;
      robot: string;
      board: string;
      periodMs: number;
      /** ATP: "atp"; ausente = v1. */
      protocol?: AnatixProtocol;
      sdk?: string;
      telemetryHz?: number;
      buffer?: number;
    }
  | { k: "V"; t: number; name: string; value: number }
  | {
      k: "E";
      t: number;
      name: string;
      data: number;
      /** ATP: nível do evento (v1 = "info"). */
      level?: AnatixEventLevel;
      message?: string;
      /** ATP: valor de texto do evento (ex.: novo estado). */
      text?: string;
    }
  | { k: "S"; t: number; machine: string; state: string }
  | { k: "T"; t: number; section: string; runs: number; avgUs: number; maxUs: number }
  | {
      k: "L";
      t: number;
      lps: number;
      avgUs: number;
      maxUs: number;
      freeRam: number;
      dropped: number;
      /** ATP: ocupação do buffer de envio do robô. */
      bufUsed?: number;
      bufPeak?: number;
      bufSize?: number;
    }
  | { k: "M"; t: number; text: string }
  /** ATP schema: declaração de uma variável. */
  | { k: "D"; t: number; key: string; label: string; type: "number" | "boolean" | "string"; unit: string; group: string }
  /** ATP metadata: um par chave/texto (codeVersion, robotVersion, profile...). */
  | { k: "X"; t: number; key: string; value: string }
  /** ATP session_start (sessão iniciada pelo robô). */
  | { k: "SS"; t: number; sessionId: string; name: string }
  /** ATP session_end. */
  | {
      k: "SE";
      t: number;
      sessionId: string;
      result: AnatixSessionResult;
      duration: number;
      samples: number;
      events: number;
    }
  /** Lacuna: `lost` pacotes não chegaram entre `from` e `t` (ms do robô). */
  | { k: "G"; t: number; from: number; lost: number };

export const ANATIX_FRAME_KINDS = ["H", "V", "E", "S", "T", "L", "M", "D", "X", "SS", "SE", "G"] as const;

export type AnatixParsed =
  | { kind: "frame"; frame: AnatixFrame }
  | { kind: "console"; text: string }
  | { kind: "invalid"; raw: string };

export type AnatixViewKey = "custom" | "charts" | "maps" | "tables" | "events";

// ---------------------------------------------------------------------------
// Painel personalizado: cada laboratório guarda uma lista de blocos (widgets)
// que o usuário monta, edita, reordena e redimensiona como quiser.
// ---------------------------------------------------------------------------

export type AnatixWidgetType =
  // Gráficos
  | "line"
  | "area"
  | "bars"
  | "scatter"
  | "histogram"
  | "gauge"
  | "kpi"
  | "radar"
  | "state-pie"
  | "event-rate"
  // Tabelas
  | "table-stats"
  | "table-samples"
  | "table-correlation"
  | "table-transitions"
  | "table-events";

export type AnatixWidgetSize = "sm" | "md" | "lg" | "full";

/** Transformação aplicada às séries antes de desenhar (linha/área). */
export type AnatixSeriesTransform = "raw" | "smooth" | "derivative" | "normalize";

/** Estatística usada nos gráficos de barras. */
export type AnatixStatKey = "last" | "avg" | "min" | "max" | "median" | "std" | "p95" | "range";

export interface AnatixWidgetOptions {
  transform?: AnatixSeriesTransform;
  /** Janela da média móvel (amostras) quando transform = "smooth". */
  smoothN?: number;
  /** Linhas em degrau. */
  step?: boolean;
  /** Áreas empilhadas. */
  stacked?: boolean;
  /** Estatísticas mostradas no gráfico de barras. */
  stats?: AnatixStatKey[];
  /** Barras na horizontal. */
  horizontal?: boolean;
  /** Número de faixas do histograma / blocos de tempo. */
  bins?: number;
  /** Limites fixos (medidor). Vazio = mínimo/máximo observado. */
  min?: number | null;
  max?: number | null;
  /** Unidade exibida (ex.: "cm", "°"). */
  unit?: string;
  /** Meta/linha de referência (linha, área, KPI, medidor). */
  target?: number | null;
  /** Máquina de estados (pizza de estados / transições). */
  machine?: string | null;
  /** Intervalo de agrupamento das tabelas de amostras, em ms. */
  bucketMs?: number;
}

export interface AnatixWidget {
  id: string;
  type: AnatixWidgetType;
  title: string;
  /** Métricas (ANX_VALUE). No mapa XY: [x, y]. Vazio = automático. */
  metrics: string[];
  size: AnatixWidgetSize;
  /** Janela de tempo em segundos (null = sessão inteira). */
  windowSec: number | null;
  options: AnatixWidgetOptions;
}

export const ANATIX_MAX_WIDGETS = 24;

/**
 * Como o robô se conecta:
 *  - serial:   Arduino/ESP32… com a biblioteca Anatix_C, pelo cabo USB (Web Serial);
 *  - pybricks: hub LEGO com Pybricks e o anatix.py, por Bluetooth ou cabo USB (FLL).
 */
export type AnatixTransport = "serial" | "pybricks";

export const ANATIX_TRANSPORTS: AnatixTransport[] = ["serial", "pybricks"];

/** Protocolo pedido ao robô: auto = tenta ATP e volta para o v1. */
export type AnatixProtocolPreference = "auto" | "atp" | "v1";

/**
 * Como as sessões são gravadas no banco:
 *  - connection: uma sessão por conexão (Manual);
 *  - robot: o robô decide com session_start/session_end (Automático, só ATP).
 * O modo "Por tentativa" é o da tela de execução do LabTest.
 */
export type AnatixRecordMode = "connection" | "robot";

export type AnatixProfileKey = "line-follower" | "navigation" | "mechanics" | "autonomous" | "teleop" | "custom";

export interface AnatixLabConfig {
  transport: AnatixTransport;
  protocol: AnatixProtocolPreference;
  recordMode: AnatixRecordMode;
  /** Perfil de telemetria (variáveis sugeridas, indicadores e painel-modelo). */
  profile: AnatixProfileKey;
  /** Só vale para `serial`. */
  baudRate: number;
  views: Record<AnatixViewKey, boolean>;
  /** Métricas mostradas no gráfico de linhas (vazio = todas). */
  chartMetrics: string[];
  /** Eixos do mapa XY (ex.: pos_x × pos_y). */
  mapX: string | null;
  mapY: string | null;
  /** Blocos do painel personalizado, na ordem em que aparecem. */
  dashboard: AnatixWidget[];
}

export const ANATIX_BAUD_RATES = [9600, 57600, 115200, 250000, 500000, 1000000] as const;

export const DEFAULT_ANATIX_CONFIG: AnatixLabConfig = {
  transport: "serial",
  protocol: "auto",
  recordMode: "connection",
  profile: "custom",
  baudRate: 115200,
  views: { custom: true, charts: true, maps: true, tables: true, events: true },
  chartMetrics: [],
  mapX: null,
  mapY: null,
  dashboard: [],
};

export interface AnatixMetricSummary {
  min: number;
  max: number;
  avg: number;
  count: number;
  last: number;
}

/** Saúde da conexão ao fim da sessão (Connection Health). */
export interface AnatixHealthSummary {
  protocol: AnatixProtocol;
  received: number;
  /** Pacotes que não chegaram (lacunas na sequência ATP). */
  lost: number;
  duplicates: number;
  invalid: number;
  /** Descartados pelo próprio robô por falta de banda. */
  robotDrops: number;
  latencyMs: number | null;
  telemetryHz: number | null;
  gaps: number;
  restarts: number;
  bufferPeak: number | null;
  bufferSize: number | null;
}

export interface AnatixSessionSummary {
  metrics: Record<string, AnatixMetricSummary>;
  states: Record<string, string>;
  sections: Record<string, { runs: number; avgUs: number; maxUs: number }>;
  events: Record<string, number>;
  loop?: { lps: number; avgUs: number; maxUs: number; freeRam: number };
  /** Eventos por nível (ATP). */
  levels?: Partial<Record<AnatixEventLevel, number>>;
  /** Metadados enviados pelo robô (codeVersion, robotVersion, profile...). */
  metadata?: Record<string, string>;
  health?: AnatixHealthSummary;
}

export interface AnatixLabRecord {
  id: string;
  name: string;
  description: string | null;
  robotName: string | null;
  board: string | null;
  config: AnatixLabConfig;
  lastConnectedAt: string | null;
  createdAt: string;
  sessionCount: number;
}

export interface AnatixSessionRecord {
  id: string;
  labId: string;
  robotName: string | null;
  board: string | null;
  baudRate: number | null;
  frameCount: number;
  invalidFrames: number;
  droppedFrames: number;
  summary: AnatixSessionSummary;
  startedAt: string;
  endedAt: string | null;
  // Session Recorder (Anatix v1.1)
  name: string | null;
  result: AnatixSessionResult | null;
  notes: string | null;
  tags: string[];
  favorite: boolean;
  profile: string | null;
  codeVersion: string | null;
  robotVersion: string | null;
  protocol: AnatixProtocol | null;
  transport: string | null;
  robotSessionId: string | null;
  recordMode: "connection" | "robot" | "attempt" | null;
  /** Tentativa do LabTest vinculada. */
  testId: string | null;
  testExecutionId: string | null;
  executionNumber: number | null;
  testName: string | null;
}
