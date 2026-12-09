import { spawnSync } from "node:child_process";

/*
 * As pausas longas saem do Reel de fala (09/12/2026, pedido do dono: "mais
 * objetivo, mais jump cut, mas não picado demais"). Onde a transcrição mostra
 * a fala parada por mais de PAUSA_MAXIMA, o trecho é dividido e o silêncio
 * sai, com FOLGA de cada lado para a frase não começar nem acabar seca. Pausa
 * curta, de respiração, fica. As legendas, escritas no tempo do Reel montado,
 * são levadas para o tempo novo.
 */

/*
 * Calibrado no áudio dos Reels de 09/12/2026: a pausa de respiração da fala
 * medida fica entre 0,35 e 0,55 s; as que o dono viu como "muito grandes"
 * tinham de 0,85 a 1,25 s, na passagem da voz para a fala e na emenda dos
 * trechos.
 */
export const PAUSA_MAXIMA = 0.6;
export const FOLGA = 0.2;

type Intervalo = { inicio: number; fim: number };
type Legenda = { inicio: number; fim: number; texto: string };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pura: divide os trechos nas pausas longas da fala. */
export function trechosSemPausas(trechos: Intervalo[], fala: Intervalo[], pausaMaxima = PAUSA_MAXIMA, folga = FOLGA): Intervalo[] {
  const saida: Intervalo[] = [];
  for (const t of trechos) {
    const dentro = fala
      // Som de menos de 0,3 s (respiração, estalo) não é fala: viraria um pedaço que pisca na tela.
      .filter((s) => s.fim > t.inicio && s.inicio < t.fim && s.fim - s.inicio >= 0.3)
      .map((s) => ({ inicio: Math.max(s.inicio, t.inicio), fim: Math.min(s.fim, t.fim) }))
      .sort((a, b) => a.inicio - b.inicio);
    if (!dentro.length) {
      saida.push({ inicio: r2(t.inicio), fim: r2(t.fim) });
      continue;
    }
    // O silêncio antes da primeira fala e depois da última também sai: é o que vira pausa na emenda dos trechos.
    let inicio = Math.max(t.inicio, dentro[0].inicio - folga);
    const fimDoTrecho = Math.min(t.fim, dentro[dentro.length - 1].fim + folga);
    for (let i = 0; i + 1 < dentro.length; i++) {
      const fimDaFala = dentro[i].fim;
      const proxima = dentro[i + 1].inicio;
      if (proxima - fimDaFala > pausaMaxima) {
        saida.push({ inicio: r2(inicio), fim: r2(fimDaFala + folga) });
        inicio = proxima - folga;
      }
    }
    saida.push({ inicio: r2(inicio), fim: r2(fimDoTrecho) });
  }
  return saida.filter((t) => t.fim > t.inicio);
}

/** Do tempo do Reel montado para o tempo do vídeo. */
function noVideo(tReel: number, trechos: Intervalo[]): number {
  let acumulado = 0;
  for (const t of trechos) {
    const d = t.fim - t.inicio;
    if (tReel <= acumulado + d) return t.inicio + (tReel - acumulado);
    acumulado += d;
  }
  const ultimo = trechos[trechos.length - 1];
  return ultimo ? ultimo.fim : tReel;
}

/** Do tempo do vídeo para o tempo do Reel montado com os trechos novos; no silêncio cortado, encosta no pedaço vizinho. */
function noReel(tVideo: number, trechos: Intervalo[], lado: "inicio" | "fim"): number {
  let acumulado = 0;
  for (let i = 0; i < trechos.length; i++) {
    const t = trechos[i];
    if (tVideo < t.inicio) return lado === "inicio" || i === 0 ? acumulado : acumulado;
    if (tVideo <= t.fim) return acumulado + (tVideo - t.inicio);
    acumulado += t.fim - t.inicio;
  }
  return acumulado;
}

/** Pura: leva as legendas do tempo dos trechos antigos para o dos novos. */
export function legendasNoTempoNovo(legendas: Legenda[], antigos: Intervalo[], novos: Intervalo[]): Legenda[] {
  return legendas
    .map((l) => ({
      texto: l.texto,
      inicio: r2(noReel(noVideo(l.inicio, antigos), novos, "inicio")),
      fim: r2(noReel(noVideo(l.fim, antigos), novos, "fim")),
    }))
    .filter((l) => l.fim - l.inicio >= 0.3);
}

/** Os trechos e as legendas sem as pausas longas. Sem fala com tempo, nada muda. */
export function semPausasLongas(
  trechos: Intervalo[] | undefined,
  legendas: Legenda[] | undefined,
  fala: Intervalo[] | null | undefined,
): { trechos?: Intervalo[]; legendas?: Legenda[]; cortes: number } {
  if (!trechos?.length || !fala?.length) return { trechos, legendas, cortes: 0 };
  const novos = trechosSemPausas(trechos, fala);
  const cortes = novos.length - trechos.length;
  const mudou = cortes > 0 || novos.some((n, i) => n.inicio !== trechos[i]?.inicio || n.fim !== trechos[i]?.fim);
  if (!mudou) return { trechos, legendas, cortes: 0 };
  return { trechos: novos, legendas: legendas ? legendasNoTempoNovo(legendas, trechos, novos) : legendas, cortes };
}

/*
 * A fala medida no áudio (09/12/2026). A legenda do site cola um bloco no
 * outro, sem buraco, e não mostra pausa nenhuma; o silêncio do áudio mostra.
 * Devolve os intervalos com som, em segundos do vídeo, só dentro dos trechos.
 */
export function falaPeloAudio(arquivo: string, trechos: Intervalo[], ruido = "-35dB"): Intervalo[] {
  const fala: Intervalo[] = [];
  for (const t of trechos) {
    const r = spawnSync(
      "ffmpeg",
      ["-hide_banner", "-ss", String(t.inicio), "-t", String(t.fim - t.inicio), "-i", arquivo, "-af", `silencedetect=noise=${ruido}:d=0.3`, "-vn", "-f", "null", "-"],
      { maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
    const silencios = silenciosDoSilencedetect(`${r.stdout ?? ""}${r.stderr ?? ""}`, t.fim - t.inicio);
    let cursor = 0;
    for (const s of silencios) {
      if (s.inicio > cursor) fala.push({ inicio: r2(t.inicio + cursor), fim: r2(t.inicio + s.inicio) });
      cursor = Math.max(cursor, s.fim);
    }
    if (cursor < t.fim - t.inicio) fala.push({ inicio: r2(t.inicio + cursor), fim: r2(t.fim) });
  }
  return fala;
}

/** Pura: os silêncios que o `silencedetect` escreveu, em segundos do pedaço lido. */
export function silenciosDoSilencedetect(saida: string, duracao: number): Intervalo[] {
  const inicios = [...saida.matchAll(/silence_start: (-?[0-9.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const fins = [...saida.matchAll(/silence_end: ([0-9.]+)/g)].map((m) => Number(m[1]));
  return inicios.map((inicio, i) => ({ inicio, fim: fins[i] ?? duracao }));
}
