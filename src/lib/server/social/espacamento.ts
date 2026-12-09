/*
 * Dois posts nunca saem colados no feed (10/11/2026).
 *
 * Medido em 09 e 10/11/2026: o post aprovado depois do horário dele saía na
 * hora da aprovação (23:04), onze minutos antes do seguinte (23:15); e dois
 * Reels de 10/11 foram aprovados para o MESMO horário, 18:07, e saíram com um
 * segundo de diferença. A escolha da vaga já respeita 45 minutos
 * (`vagasDaTarde`), mas a liberação da fila não perguntava nada: ela punha o
 * post no horário planejado, ou agora, sem olhar o que já estava agendado.
 *
 * A regra mora aqui e vale na liberação, que é a porta por onde TODO post
 * passa (plano, complemento, Reel, peça feita à mão no chat): o horário é o
 * planejado, ou agora se ele passou, e é empurrado para depois enquanto
 * estiver a menos de 45 minutos de outro post agendado ou publicado. Rascunho
 * não conta, porque pode nunca ser aprovado.
 */
export const ESPACAMENTO_MINIMO_MINUTOS = 45;

/**
 * Quanto depois do horário planejado o post ainda conta como "no horário"
 * (08/12/2026). O relógio da fila libera alguns segundos depois do horário
 * marcado, e sem tolerância todo post liberado pelo relógio virava atrasado:
 * ia para depois de todas as vagas reservadas do dia. Em 08/12 os posts das
 * 11:30, 12:15 e 13:00 saíram às 21:15, 22:00 e 22:45.
 */
export const TOLERANCIA_DO_ATRASO_MINUTOS = 10;

export function horarioSemColar(entrada: {
  planejadoMs: number | null;
  agoraMs: number;
  /** Instantes dos OUTROS posts agendados ou publicados. */
  ocupadosMs: number[];
  /**
   * Horários planejados dos outros posts que ainda vão ser liberados
   * (08/12/2026). Só valem para o post ATRASADO: ele procura um intervalo
   * livre que não tome a vaga de ninguém. Sem isso, aprovar a fila às 09:00
   * pôs os cinco posts vencidos de 06:15 a 09:15 em sequência, e cada post do
   * resto do dia foi empurrado para depois deles, terminando às 23:15.
   */
  reservadosMs?: number[];
  espacamentoMinutos?: number;
  /** O dono forçou no chat (`publicar_de_madrugada`): a madrugada não empurra para a manhã. */
  madrugadaLiberada?: boolean;
}): number {
  const fora = entrada.madrugadaLiberada ? (ms: number) => ms : foraDaMadrugada;
  const espacamento = (entrada.espacamentoMinutos ?? ESPACAMENTO_MINIMO_MINUTOS) * 60_000;
  const planejado = entrada.planejadoMs !== null && Number.isFinite(entrada.planejadoMs) ? entrada.planejadoMs : null;
  const tolerancia = TOLERANCIA_DO_ATRASO_MINUTOS * 60_000;
  const atrasado = planejado === null || planejado < entrada.agoraMs - tolerancia;
  let t = Math.max(planejado ?? entrada.agoraMs, entrada.agoraMs);
  const obstaculos = [...entrada.ocupadosMs, ...(atrasado ? (entrada.reservadosMs ?? []) : [])]
    .filter((o) => Number.isFinite(o))
    .sort((a, b) => a - b);
  // Cada volta empurra para depois de um post, ou para fora da madrugada; com N posts, N voltas bastam.
  for (let i = 0; i <= obstaculos.length + 2; i++) {
    const manha = fora(t);
    if (manha !== t) {
      t = manha;
      continue;
    }
    const colado = obstaculos.find((o) => Math.abs(o - t) < espacamento);
    if (colado === undefined) return t;
    t = colado + espacamento;
  }
  return fora(t);
}

/*
 * Nunca de madrugada (09/12/2026, regra do dono: pouca gente online). O post
 * cujo horário cai entre 22:30 e 06:15 de Brasília sai às 06:15 da manhã
 * seguinte, e a régua dos 45 minutos roda de novo a partir dali. Vale para todo
 * post, porque a liberação da fila é a porta de todos. Brasília é UTC-3 o ano
 * inteiro desde 2019.
 */
export const INICIO_DA_MADRUGADA = "22:30";
export const FIM_DA_MADRUGADA = "06:15";
const DESVIO_DE_BRASILIA_MS = -3 * 3_600_000;

function minutosDe(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** O mesmo instante, ou 06:15 de Brasília da manhã seguinte quando ele cai na madrugada. */
export function foraDaMadrugada(ms: number): number {
  const local = new Date(ms + DESVIO_DE_BRASILIA_MS);
  const minutos = local.getUTCHours() * 60 + local.getUTCMinutes();
  const inicio = minutosDe(INICIO_DA_MADRUGADA);
  const fim = minutosDe(FIM_DA_MADRUGADA);
  if (minutos > inicio || minutos < fim) {
    const dia = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
    if (minutos > inicio) dia.setUTCDate(dia.getUTCDate() + 1);
    return dia.getTime() + fim * 60_000 - DESVIO_DE_BRASILIA_MS;
  }
  return ms;
}
