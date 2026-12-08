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
}): number {
  const espacamento = (entrada.espacamentoMinutos ?? ESPACAMENTO_MINIMO_MINUTOS) * 60_000;
  const planejado = entrada.planejadoMs !== null && Number.isFinite(entrada.planejadoMs) ? entrada.planejadoMs : null;
  const tolerancia = TOLERANCIA_DO_ATRASO_MINUTOS * 60_000;
  const atrasado = planejado === null || planejado < entrada.agoraMs - tolerancia;
  let t = Math.max(planejado ?? entrada.agoraMs, entrada.agoraMs);
  const obstaculos = [...entrada.ocupadosMs, ...(atrasado ? (entrada.reservadosMs ?? []) : [])]
    .filter((o) => Number.isFinite(o))
    .sort((a, b) => a - b);
  // Cada volta empurra para depois de um post; com N posts, N voltas bastam.
  for (let i = 0; i <= obstaculos.length; i++) {
    const colado = obstaculos.find((o) => Math.abs(o - t) < espacamento);
    if (colado === undefined) return t;
    t = colado + espacamento;
  }
  return t;
}
