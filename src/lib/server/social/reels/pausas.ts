/*
 * As pausas longas saem do Reel de fala (09/12/2026, pedido do dono: "mais
 * objetivo, mais jump cut, mas não picado demais"). Onde a transcrição mostra
 * a fala parada por mais de PAUSA_MAXIMA, o trecho é dividido e o silêncio
 * sai, com FOLGA de cada lado para a frase não começar nem acabar seca. Pausa
 * curta, de respiração, fica. As legendas, escritas no tempo do Reel montado,
 * são levadas para o tempo novo.
 */

export const PAUSA_MAXIMA = 0.8;
export const FOLGA = 0.25;

type Intervalo = { inicio: number; fim: number };
type Legenda = { inicio: number; fim: number; texto: string };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Pura: divide os trechos nas pausas longas da fala. */
export function trechosSemPausas(trechos: Intervalo[], fala: Intervalo[], pausaMaxima = PAUSA_MAXIMA, folga = FOLGA): Intervalo[] {
  const saida: Intervalo[] = [];
  for (const t of trechos) {
    const dentro = fala
      .filter((s) => s.fim > t.inicio && s.inicio < t.fim)
      .map((s) => ({ inicio: Math.max(s.inicio, t.inicio), fim: Math.min(s.fim, t.fim) }))
      .sort((a, b) => a.inicio - b.inicio);
    let inicio = t.inicio;
    for (let i = 0; i + 1 < dentro.length; i++) {
      const fimDaFala = dentro[i].fim;
      const proxima = dentro[i + 1].inicio;
      if (proxima - fimDaFala > pausaMaxima) {
        saida.push({ inicio: r2(inicio), fim: r2(fimDaFala + folga) });
        inicio = proxima - folga;
      }
    }
    saida.push({ inicio: r2(inicio), fim: r2(t.fim) });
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
  if (cortes <= 0) return { trechos, legendas, cortes: 0 };
  return { trechos: novos, legendas: legendas ? legendasNoTempoNovo(legendas, trechos, novos) : legendas, cortes };
}
