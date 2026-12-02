import type { Tarefa } from "../tarefas-store";

/**
 * A triagem que abre sem segurar a conversa (02/12/2026).
 *
 * Abrir a triagem lê todas as fontes e busca os vídeos do dia, e isso passava
 * do tempo que o Claude espera por uma ferramenta: o `fazer_o_dia` da Bruna
 * esgotou duas vezes seguidas e o dia não começou. Agora a abertura tem prazo:
 * passou dele, a ferramenta responde "aguarde" e a abertura continua no
 * processo. A chamada seguinte encontra a mesma abertura andando (ou pronta) e
 * nunca começa outra para o mesmo dia.
 */
export const PRAZO_DA_TRIAGEM_MS = 25_000;

const emAndamento = new Map<string, Promise<Tarefa[]>>();

export async function abrirComPrazo(
  chave: string,
  abrir: () => Promise<Tarefa[]>,
  prazoMs: number = PRAZO_DA_TRIAGEM_MS,
): Promise<Tarefa[] | "andando"> {
  let promessa = emAndamento.get(chave);
  if (!promessa) {
    promessa = abrir().finally(() => {
      // Some do mapa um pouco depois: a chamada que chega no mesmo instante ainda a encontra.
      setTimeout(() => emAndamento.delete(chave), 1_000);
    });
    // Falha não fica sem dono: quem esperar recebe o erro; quem não esperar não derruba o processo.
    promessa.catch((e: unknown) => console.error(`[MCP DIA] triagem ${chave}:`, e instanceof Error ? e.message : e));
    emAndamento.set(chave, promessa);
  }
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<"andando">((r) => {
    relogio = setTimeout(() => r("andando"), prazoMs);
  });
  try {
    return await Promise.race([promessa, prazo]);
  } finally {
    clearTimeout(relogio);
  }
}
