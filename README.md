# Anatix Host SDK (TypeScript)

O lado do **computador ou navegador** do Anatix. Recebe as linhas que o robô envia (Anatix_C ou Anatix_pybricks) e as transforma em dados prontos para gráficos, sessões e comparações. É o mesmo código que roda no LabTest do RoboStage, separado para ser usado em outros painéis, ferramentas de linha de comando ou testes.

- Lê **ATP 1.0** (JSON por linha) e o protocolo de texto **v1** (`$ANX,…*CK`).
- Escolhe o protocolo sozinho: tenta ATP e cai para v1 se o robô não responder em 3,5 s.
- Mede a **saúde da conexão**: pacotes perdidos, duplicados, reinícios, latência e frequência real.
- Guarda uma sessão em memória (`AnatixStore`): séries, eventos com nível, estados, sessões do robô e lacunas.
- Calcula os **indicadores do Compare** (erro médio, RMSE, overshoot, acomodação…) e a % de melhoria.

Não tem dependências em tempo de execução. Não envia nenhum comando de movimento: só PING, HELLO, STOP, RATE, HZ e RESET de telemetria.

## Uso

```ts
import { AnatixLink, AnatixStore } from "@robostage/anatix-host-sdk";

const link = new AnatixLink("auto");          // "auto" | "atp" | "v1"
const store = new AnatixStore();

link.start(Date.now());                       // a cada conexão nova
let sawValid = false;
send(link.nextPing());                        // "ATP PING 1" ou "ANX PING"

onLine((line) => {
  const r = link.handleLine(line);            // { frames, hello, console, invalid, valid }
  sawValid ||= r.valid;
  for (const f of r.frames) store.add(f);
});

setInterval(() => {
  if (link.maybeFallback(Date.now(), sawValid)) send(link.nextPing());   // passou para v1
}, 500);

link.health.summary();   // { protocol, received, lost, latencyMs, telemetryHz, … }
store.summary();         // métricas por variável, níveis, metadados
```

`send` e `onLine` são seus: Web Serial, Pybricks BLE, `serialport` no Node etc. O SDK só lida com texto.

### Comparar sessões

```ts
import { alignedSeries, computeIndicators, improvement } from "@robostage/anatix-host-sdk";

const a = alignedSeries(storeA, "line.error", { kind: "start" });   // null se a âncora não existir
const ind = a && computeIndicators(a.t, a.v, { asError: true, target: 0, tolerance: 2 }, 0);
ind?.mae;  // null também quando não há amostras
improvement(4.45, 12.55, true);  // ≈ 64,5 (% de melhoria; menor é melhor)
```

## Módulos

| Arquivo | Conteúdo |
|---|---|
| `src/atp.ts` | `parseAtpPacket`, `parseAnyLine`, `atpToFrames`, `anatixCommands` |
| `src/protocol.ts` | Parser e checksum do protocolo v1 |
| `src/link.ts` | `AnatixLink`: escolha de protocolo, fallback, ping, lacunas |
| `src/health.ts` | `ConnectionHealth` |
| `src/store.ts` | `AnatixStore`: a sessão em memória |
| `src/compare.ts` | Alinhamento, indicadores, melhoria, grupos |
| `src/types.ts` | Tipos compartilhados com a plataforma (`AnatixFrame` e os outros) |
| `ATP.md` | Especificação do protocolo ATP 1.0 |

## Compilar e testar

```bash
npm install
npm test      # compila para dist/ (CommonJS + .d.ts) e roda test/sdk.test.js
```

Versão 0.2.0, par das bibliotecas Anatix_C 0.2.0 e Anatix_pybricks 0.2.0.
