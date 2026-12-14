import { z } from "zod";

/**
 * O leitor frio (11/12/2026, fase 2 da arquitetura por agentes).
 *
 * As guardas conferem se o texto é VERDADE. Ninguém conferia se ele é
 * ENTENDIDO por quem nunca ouviu falar do assunto: a capa do Ellison falava de
 * "contrato" sem dizer qual, o Reel do Huang mostrava a pergunta e não a
 * resposta. O leitor frio lê a peça pronta como o leitor a vê, sem o pacote de
 * fatos e sem o briefing, e responde com TRECHOS LITERAIS dela.
 *
 * Duas regras que vieram de incidentes:
 *
 * 1. Ele julga compreensão, não interesse. "Não entendi quem, o quê ou o
 *    contexto" volta para o texto. "Entendi e não me interessa" vira aviso no
 *    painel, nunca reescrita: pedir interesse ao redator fabrica alcance que a
 *    fonte não sustenta (incidente de 06/10/2026, "Duas réguas empurrando o
 *    carrossel"). O interesse é decidido no plano, pelo briefing de ângulo.
 * 2. Toda resposta precisa de um trecho que o CÓDIGO acha na peça. Quem lê é o
 *    mesmo Claude que viu o pacote; resposta livre seria completada de memória.
 *    Trecho vazio ou que não está na peça conta como "não respondido".
 */

const Resposta = z.object({ trecho: z.string().default(""), entendi: z.string().default("") });

export const LeituraFriaSchema = z.object({
  quem: Resposta.extend({ sei_quem_e: z.boolean().describe("A peça diz quem ele é (cargo, empresa, por que importa)?") }).describe("Quem está no centro e QUEM ELE É (cargo, empresa), com o trecho literal da peça; vazio se a peça não diz."),
  o_que: Resposta.describe("O que aconteceu, com o trecho literal."),
  pergunta: Resposta.optional().describe("A resposta à pergunta de contexto, com o trecho literal; vazio se a peça não responde."),
  so_a_capa: z.object({ sei_do_que_se_trata: z.boolean(), o_que_ficou_vago: z.string().default("") }),
  fecha: z.object({ trecho: z.string().default(""), completo: z.boolean() }).optional().describe("Só vídeo: a fala termina com uma ideia completa?"),
  interessa: z.object({ sim: z.boolean(), por_que: z.string().default("") }),
  o_que_falta: z.array(z.string()).default([]),
});

export type LeituraFria = z.infer<typeof LeituraFriaSchema>;

export const ESQUEMA_DA_LEITURA_FRIA = z.toJSONSchema(LeituraFriaSchema, { io: "input" }) as Record<string, unknown>;

export const TIPO_DA_LEITURA_FRIA = "ler_frio" as const;

/** A peça como o leitor a vê, em ordem. É contra este texto que os trechos são conferidos. */
export type PecaVisivel = { formato: "post" | "reel"; partes: Array<{ rotulo: string; texto: string }> };

/** Pura: o post como aparece no feed: capa, slides e o começo da legenda (o que aparece antes do "mais"). */
export function postVisivel(copy: { headline: string; slides?: Array<{ corpo?: string; titulo?: string }> }, legenda: string): PecaVisivel {
  return {
    formato: "post",
    partes: [
      { rotulo: "CAPA", texto: copy.headline },
      ...(copy.slides ?? []).map((s, i) => ({ rotulo: `SLIDE ${i + 1}`, texto: (s.corpo ?? "").trim() })).filter((p) => p.texto),
      { rotulo: "LEGENDA (começo)", texto: legenda.slice(0, 300) },
    ],
  };
}

/** Pura: o Reel como aparece: manchete na tela, narração e a legenda da fala, em ordem. */
export function reelVisivel(t: { manchete: string; narracao?: { modo?: string; texto?: string } | null; legendas?: Array<{ texto: string }> }): PecaVisivel {
  const fala = (t.legendas ?? []).map((l) => l.texto).join(" ").trim();
  const narracao = (t.narracao?.texto ?? "").replace(/\[[^\]]*\]\s*/g, "").trim();
  return {
    formato: "reel",
    partes: [
      { rotulo: "MANCHETE NA TELA", texto: t.manchete },
      ...(narracao ? [{ rotulo: `NARRAÇÃO (${t.narracao?.modo ?? ""})`, texto: narracao }] : []),
      { rotulo: "LEGENDA DA FALA, em ordem", texto: fala || "(nenhuma: o vídeo mostra a cena, sem fala legendada)" },
    ],
  };
}

const SYSTEM = [
  "Você é um leitor brasileiro de 30 anos que pensa em morar nos Estados Unidos, rolando o Instagram no celular.",
  "Você NÃO sabe nada além do que está escrito na peça: não complete com o que sabe do mundo, nem com o que leu antes nesta conversa. Se a peça não diz, você não sabe.",
  "Leia a peça na ordem em que ela aparece e responda com TRECHOS COPIADOS LITERALMENTE da peça. A plataforma procura cada trecho na peça: trecho que não está nela conta como resposta em branco.",
  "quem: quem está no centro e QUEM ELE É (cargo, empresa), para quem nunca ouviu falar; sei_quem_e diz se a peça explica quem ele é. o_que: o que aconteceu. so_a_capa: lendo SÓ a capa ou a manchete na tela, você sabe do que se trata? Se algo ficou vago (\"contrato\", \"recado\", \"isso\"), diga o quê.",
  "fecha (só vídeo): a fala ou a narração termina com uma ideia completa, ou fica no meio (pergunta sem resposta, frase cortada)? Copie o trecho final.",
  "interessa: você liga para isso? Responda nos seus termos, com franqueza. o_que_falta: o que você precisaria saber para entender.",
].join("\n");

/** Pura: a instrução do leitor frio. Nunca leva o pacote de fatos nem o briefing, só a pergunta de contexto. */
export function instrucaoDaLeituraFria(peca: PecaVisivel, pergunta: string | null): { system: string; user: string; orientacao: string } {
  const texto = peca.partes.map((p) => `${p.rotulo}: ${p.texto}`).join("\n");
  return {
    system: SYSTEM,
    user: [
      `A PEÇA (${peca.formato === "reel" ? "Reel de vídeo" : "post em carrossel"}):\n${texto}`,
      pergunta ? `PERGUNTA DE CONTEXTO: ${pergunta} Responda em "pergunta", com o trecho da peça que responde, ou vazio.` : "",
      peca.formato === "reel" ? "" : 'Não preencha "fecha": é só para vídeo.',
    ]
      .filter(Boolean)
      .join("\n\n"),
    orientacao: "Leia de preferência numa conversa nova, sem o pacote de fatos. Responda SÓ com o JSON do esquema.",
  };
}

function normalizar(t: string): string {
  return t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[“”"'‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Pura: o trecho está na peça? Ignora caixa, acento, aspas e espaço; menos de 3 palavras não prova nada. */
export function trechoNaPeca(trecho: string, peca: PecaVisivel): boolean {
  const t = normalizar(trecho).replace(/[.,;:!?…]+$/g, "");
  if (t.split(" ").filter(Boolean).length < 3) return false;
  return normalizar(peca.partes.map((p) => p.texto).join(" \n ")).includes(t);
}

export type VeredictoDaLeitura = {
  /** O que volta para o texto: o leitor não entendeu. */
  naoEntendeu: string[];
  /** O que vai ao painel como aviso: entendeu e não se interessou. */
  avisos: string[];
};

/** Pura: o veredito da leitura, com os trechos conferidos na peça. */
export function julgarLeitura(leitura: LeituraFria, peca: PecaVisivel, pergunta: string | null): VeredictoDaLeitura {
  const naoEntendeu: string[] = [];
  const avisos: string[] = [];
  if (!trechoNaPeca(leitura.quem.trecho, peca) || !leitura.quem.sei_quem_e) {
    naoEntendeu.push("o leitor não achou na peça quem é a pessoa ou a empresa do centro (cargo, empresa): apresente-a na primeira menção");
  }
  if (!trechoNaPeca(leitura.o_que.trecho, peca)) naoEntendeu.push("o leitor não achou na peça o que aconteceu, dito com clareza");
  /*
   * A pergunta de contexto sem resposta é AVISO, não reescrita (14/12/2026).
   * No ensaio do primeiro dia o Goldman caiu por não dizer quantas vagas de
   * júnior abre por ano: o redator só responde o que a fonte traz, então o
   * reparo não teria saída. O painel vê o aviso e decide.
   */
  if (pergunta && !trechoNaPeca(leitura.pergunta?.trecho ?? "", peca)) {
    avisos.push(`LEITOR_FRIO: a peça não responde à pergunta de contexto do editor-chefe (${pergunta})`);
  }
  if (!leitura.so_a_capa.sei_do_que_se_trata) {
    naoEntendeu.push(`lendo só a ${peca.formato === "reel" ? "manchete na tela" : "capa"}, o leitor não sabe do que se trata${leitura.so_a_capa.o_que_ficou_vago ? `: ficou vago "${leitura.so_a_capa.o_que_ficou_vago}"` : ""}`);
  }
  if (peca.formato === "reel" && leitura.fecha && !leitura.fecha.completo) {
    naoEntendeu.push("a fala termina no meio (pergunta sem resposta ou frase cortada): escolha um trecho que feche uma ideia");
  }
  if (leitura.o_que_falta.length) avisos.push(`LEITOR_FRIO: faltou ${leitura.o_que_falta.slice(0, 4).join("; ")}`);
  if (!leitura.interessa.sim) avisos.push(`LEITOR_FRIO: entendeu e não se interessou (${leitura.interessa.por_que.trim() || "sem motivo"})`);
  return { naoEntendeu, avisos };
}
