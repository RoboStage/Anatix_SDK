// ---------------------------------------------------------------------------
// Compare (Anatix v1.1, 4.5): indicadores de uma métrica por sessão,
// alinhamento das execuções e diferença em relação à referência.
//
// Convenção: "erro" é a distância até o alvo. Com `asError` a própria métrica
// já é um erro (alvo 0, ex.: line.error, gyro.error); com `target` o erro é
// valor − alvo; sem nenhum dos dois, os indicadores de erro ficam vazios e só
// valem os de forma do sinal (média, desvio, amplitude...).
// ---------------------------------------------------------------------------

import type { AnatixSessionResult } from "./types";
import type { AnatixStore } from "./store";

export type AlignMode =
  | { kind: "start" }
  | { kind: "event"; name: string }
  | { kind: "state"; machine: string; state: string };

export interface IndicatorOptions {
  /** A métrica já é um erro (alvo 0). */
  asError: boolean;
  /** Alvo (quando a métrica não é um erro). */
  target: number | null;
  /** Faixa de estabilização: |erro| ≤ tolerância. Null = 5% do erro inicial. */
  tolerance: number | null;
}

export interface Indicators {
  samples: number;
  /** s */
  duration: number;
  mean: number;
  std: number;
  min: number;
  max: number;
  amplitude: number;
  /** Indicadores de erro (null sem alvo). */
  mae: number | null;
  rmse: number | null;
  maxError: number | null;
  finalError: number | null;
  overshoot: number | null;
  /** s até o erro ficar dentro da faixa até o fim (null = não estabilizou). */
  settling: number | null;
  /** Trocas de sinal do erro (com histerese): frequência de oscilação. */
  crossings: number | null;
  /** Eventos de nível warning/error na janela. */
  failures: number;
}

export type IndicatorKey = Exclude<keyof Indicators, "samples">;

export const INDICATORS: {
  key: IndicatorKey;
  label: string;
  /** Menor é melhor (positivo no % de melhoria quando diminui). */
  lowerIsBetter: boolean | null;
  unit?: "metric" | "s";
  error?: boolean;
}[] = [
  { key: "mae", label: "Erro médio absoluto", lowerIsBetter: true, unit: "metric", error: true },
  { key: "rmse", label: "RMSE", lowerIsBetter: true, unit: "metric", error: true },
  { key: "maxError", label: "Erro máximo", lowerIsBetter: true, unit: "metric", error: true },
  { key: "finalError", label: "Erro final", lowerIsBetter: true, unit: "metric", error: true },
  { key: "overshoot", label: "Overshoot", lowerIsBetter: true, unit: "metric", error: true },
  { key: "settling", label: "Tempo de estabilização", lowerIsBetter: true, unit: "s", error: true },
  { key: "crossings", label: "Oscilações (trocas de sinal)", lowerIsBetter: true, error: true },
  { key: "std", label: "Desvio padrão", lowerIsBetter: true, unit: "metric" },
  { key: "amplitude", label: "Amplitude", lowerIsBetter: null, unit: "metric" },
  { key: "mean", label: "Média", lowerIsBetter: null, unit: "metric" },
  { key: "min", label: "Mínimo", lowerIsBetter: null, unit: "metric" },
  { key: "max", label: "Máximo", lowerIsBetter: null, unit: "metric" },
  { key: "duration", label: "Duração", lowerIsBetter: null, unit: "s" },
  { key: "failures", label: "Eventos de falha", lowerIsBetter: true },
];

/** Instante (ms do robô) que vira o zero do alinhamento. Null = não achou. */
export function alignOrigin(store: AnatixStore, align: AlignMode): number | null {
  if (align.kind === "start") {
    // Começo da sessão do robô, se houver; senão o primeiro dado.
    return store.robotSessions[0]?.startT ?? store.firstT;
  }
  if (align.kind === "event") {
    return store.events.find((e) => e.name === align.name)?.t ?? null;
  }
  return store.transitions.find((s) => s.machine === align.machine && s.state === align.state)?.t ?? null;
}

/** Série da métrica com o tempo em segundos a partir da origem do alinhamento. */
export function alignedSeries(store: AnatixStore, metric: string, align: AlignMode): { t: number[]; v: number[] } | null {
  const s = store.metrics.get(metric);
  const origin = alignOrigin(store, align);
  if (!s || origin === null) return null;
  const t: number[] = [];
  const v: number[] = [];
  for (let i = 0; i < s.t.length; i++) {
    if (s.t[i] < origin) continue;
    t.push((s.t[i] - origin) / 1000);
    v.push(s.v[i]);
  }
  return { t, v };
}

export function computeIndicators(
  t: number[],
  v: number[],
  opts: IndicatorOptions,
  failures = 0,
): Indicators | null {
  const n = Math.min(t.length, v.length);
  if (n === 0) return null;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    sum += v[i];
    if (v[i] < min) min = v[i];
    if (v[i] > max) max = v[i];
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (v[i] - mean) ** 2;
  const std = n > 1 ? Math.sqrt(sq / (n - 1)) : 0;

  const base: Indicators = {
    samples: n,
    duration: t[n - 1] - t[0],
    mean,
    std,
    min,
    max,
    amplitude: max - min,
    mae: null,
    rmse: null,
    maxError: null,
    finalError: null,
    overshoot: null,
    settling: null,
    crossings: null,
    failures,
  };

  const target = opts.asError ? 0 : opts.target;
  if (target === null || !Number.isFinite(target)) return base;

  const e = v.slice(0, n).map((x) => x - target);
  let abs = 0;
  let sq2 = 0;
  let maxErr = 0;
  for (const x of e) {
    abs += Math.abs(x);
    sq2 += x * x;
    if (Math.abs(x) > maxErr) maxErr = Math.abs(x);
  }

  // Overshoot: quanto passou do alvo depois de se aproximar dele pelo lado inicial.
  const e0 = e[0];
  let overshoot = 0;
  if (e0 !== 0) {
    for (const x of e) {
      const beyond = e0 > 0 ? -x : x; // do outro lado do alvo
      if (beyond > overshoot) overshoot = beyond;
    }
  }

  // Estabilização: último instante fora da faixa.
  const tol = opts.tolerance !== null && opts.tolerance > 0 ? opts.tolerance : Math.max(Math.abs(e0) * 0.05, 1e-9);
  let lastOut = -1;
  for (let i = 0; i < n; i++) if (Math.abs(e[i]) > tol) lastOut = i;
  const settling = lastOut === -1 ? 0 : lastOut === n - 1 ? null : t[lastOut + 1] - t[0];

  // Trocas de sinal, ignorando o ruído dentro de metade da faixa.
  const hyst = tol / 2;
  let sign = 0;
  let crossings = 0;
  for (const x of e) {
    const s = x > hyst ? 1 : x < -hyst ? -1 : 0;
    if (s === 0) continue;
    if (sign !== 0 && s !== sign) crossings++;
    sign = s;
  }

  return {
    ...base,
    mae: abs / n,
    rmse: Math.sqrt(sq2 / n),
    maxError: maxErr,
    finalError: e[n - 1],
    overshoot,
    settling,
    crossings,
  };
}

/** Eventos de falha (warning/error) a partir da origem do alinhamento. */
export function failureCount(store: AnatixStore, align: AlignMode): number {
  const origin = alignOrigin(store, align) ?? -Infinity;
  return store.events.filter((e) => e.t >= origin && (e.level === "error" || e.level === "warning")).length;
}

/**
 * Variação percentual em relação à referência, no sentido de "melhor":
 * positivo = melhorou (para indicadores em que menor é melhor, diminuiu).
 * Null quando não há como comparar (referência 0, sem sentido, sem dado).
 */
export function improvement(value: number | null, reference: number | null, lowerIsBetter: boolean | null): number | null {
  if (value === null || reference === null || lowerIsBetter === null) return null;
  if (!Number.isFinite(value) || !Number.isFinite(reference)) return null;
  const ref = Math.abs(reference);
  if (ref < 1e-12) return value === reference ? 0 : null;
  const delta = (Math.abs(reference) - Math.abs(value)) / ref;
  return (lowerIsBetter ? delta : -delta) * 100;
}

// ---------------------------------------------------------------------------
// Conjuntos de execuções (evita concluir com base em uma tentativa só)
// ---------------------------------------------------------------------------

export interface CompareSession {
  id: string;
  label: string;
  result: AnatixSessionResult | null;
  metadata: Record<string, string>;
  indicators: Indicators | null;
}

export interface GroupStat {
  mean: number;
  std: number;
  n: number;
}

export interface CompareGroup {
  key: string;
  sessions: CompareSession[];
  stats: Partial<Record<IndicatorKey, GroupStat>>;
}

/** Valor que define o grupo de uma sessão: resultado ou um metadado. */
export function groupValue(s: CompareSession, by: string): string {
  if (by === "result") return s.result ?? "sem resultado";
  return s.metadata[by] ?? "(sem valor)";
}

export function groupSessions(sessions: CompareSession[], by: string): CompareGroup[] {
  const map = new Map<string, CompareSession[]>();
  for (const s of sessions) {
    const k = groupValue(s, by);
    const list = map.get(k);
    if (list) list.push(s);
    else map.set(k, [s]);
  }
  return [...map].map(([key, list]) => {
    const stats: CompareGroup["stats"] = {};
    for (const { key: ind } of INDICATORS) {
      const vals = list
        .map((s) => s.indicators?.[ind])
        .filter((x): x is number => typeof x === "number" && Number.isFinite(x));
      if (vals.length === 0) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const std = vals.length > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1)) : 0;
      stats[ind] = { mean, std, n: vals.length };
    }
    return { key, sessions: list, stats };
  });
}

/** Métricas numéricas presentes em todas as sessões (as comparáveis). */
export function commonMetrics(stores: AnatixStore[]): string[] {
  if (stores.length === 0) return [];
  const [first, ...rest] = stores;
  return [...first.metrics.keys()].filter((m) => rest.every((s) => s.metrics.has(m))).sort();
}

/** Nomes de eventos e estados disponíveis para alinhar (em todas as sessões). */
export function alignAnchors(stores: AnatixStore[]) {
  const every = <T>(fn: (s: AnatixStore) => Set<T>) => {
    const sets = stores.map(fn);
    if (sets.length === 0) return [] as T[];
    return [...sets[0]].filter((x) => sets.every((set) => set.has(x)));
  };
  return {
    events: every((s) => new Set(s.events.map((e) => e.name))).sort(),
    states: every((s) => new Set(s.transitions.map((x) => `${x.machine}=${x.state}`))).sort(),
  };
}
