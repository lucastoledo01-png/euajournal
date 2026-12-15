import { REGRAS_DO_DONO_PARA_A_MANCHETE } from "@/lib/server/social/manchete";
import { z } from "zod";
import { conferirNarracao, vozConfigurada } from "@/lib/server/social/reels/narracao";
import { blocoDosAntiexemplos } from "@/lib/server/editorial/fundacao";
import { AnguloSchema, blocoDoAngulo, type Angulo } from "../dia/angulo";
import type { PacoteFactual } from "@/lib/server/editorial/pacote-factual";
import { validarAncoragem } from "@/lib/server/editorial/pacote-factual";
import { REGRA_DO_DOLAR } from "@/lib/server/editorial/dolar-em-portugues";
import { limparVicios } from "@/lib/server/newsroom/anti-vicios";
import { conferirFormaDaLegenda } from "@/lib/server/social/forma-da-legenda";
import { maximoDeReparos } from "@/lib/server/social/gerador";
import { canalDoCandidato } from "@/lib/server/social/reels/canais";
import type { CandidatoDeReel, CandidatosDeReel, PreparoDoReel, TextoDoReel } from "@/lib/server/social/reels/candidatos";
import type { Segmento } from "@/lib/server/social/reels/transcricao";
import {
  ajustarAosCortesDeCena,
  caixasParaBorrar,
  caixasSeTocam,
  corteNoRosto,
  rostoValido,
  segundosDaFolha,
  videoEmPe,
} from "@/lib/server/social/reels/corte";
import type { Tarefa, TarefasStore } from "../tarefas-store";

/**
 * A escrita do Reel pelo Claude (28/10/2026).
 *
 * O Reel não tem pauta nem pacote factual da esteira: o material é o próprio
 * vídeo (título, legenda e autor de quem publicou), a história do termômetro
 * com que ele casou, e a folha de quadros com o corte proposto. A âncora é
 * esse material: número e nome que não estão nele não entram (`validarAncoragem`,
 * a mesma conferência do post).
 *
 * O laço é o do post: entrega, guardas, reparo até o teto de
 * `maximoDeReparos`, e depois descarte. Aceita a escrita, o texto vai para o
 * candidato e o worker renderiza. A reprovação no painel reabre esta tarefa
 * com o motivo (`reabrirEscritaDoReel`).
 */

export const TIPO_DA_ESCRITA_DO_REEL = "escrever_reel" as const;

const CorteSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  largura: z.number().int().min(32),
  altura: z.number().int().min(32),
});

export const TextoDoReelSchema = z.object({
  molde: z.enum(["a", "b"]).describe("a: o vídeo na moldura do template; b: tela cheia com caixas brancas."),
  rotulo: z.string().min(1).max(24).describe("Molde A: a palavra da faixa vermelha, em caixa alta (ex.: TARIFAS)."),
  categoria: z
    .string()
    .min(1)
    .max(24)
    .describe("Molde B: a editoria ou o tema da etiqueta (ex.: POLÍTICA, ECONOMIA, TECNOLOGIA). Nunca o crédito nem o nome do veículo: o crédito vai na legenda do post."),
  linhas: z.array(z.string().min(1).max(30)).min(2).max(3).describe("A manchete em 2 ou 3 linhas curtas, em caixa alta no molde A."),
  destaque: z.number().int().min(0).max(2).default(1).describe("Qual linha sai em vermelho no molde A (0, 1 ou 2)."),
  legenda: z.object({
    gancho: z.string().min(1).describe("O lide: ator, verbo, fato e quando, em uma ou duas frases."),
    paragrafos: z.array(z.string().min(1)).max(4).default([]),
  }),
  corte: CorteSchema.nullable().optional().describe("Só se quiser trocar o corte proposto: em pixels do vídeo original."),
  trechos: z
    .array(z.object({ inicio: z.number().min(0), fim: z.number().positive() }))
    .max(4)
    .optional()
    .describe("Os trechos da FALA que entram no Reel, em segundos do vídeo, em ordem e sem sobreposição; somados, de 15 a 45 s."),
  legendas: z
    .array(z.object({ inicio: z.number().min(0), fim: z.number().positive(), texto: z.string() }))
    .max(80)
    .optional()
    .describe("A fala traduzida para o português, em pedaços curtos (até 7 palavras), em segundos do Reel montado: o 0 é o começo do primeiro trecho, e os trechos ficam colados."),
  narracao: z
    .object({
      modo: z.enum(["gancho", "narrado"]),
      texto: z.string().min(1).max(800),
      pronuncia: z
        .array(z.object({ escrita: z.string().min(1), falada: z.string().min(1) }))
        .max(12)
        .optional()
        .describe('Nome estrangeiro que a voz em português leria errado, com a grafia falada e o MESMO número de palavras: {"escrita":"Jerome Powell","falada":"Djêrom Páuel"}.'),
    })
    .nullable()
    .optional()
    .describe('Só quando a VOZ DO EUA.JOURNAL estiver disponível. "gancho": 1 ou 2 frases que abrem o Reel antes da fala. "narrado": o vídeo sem ninguém falando, contado pela voz do começo ao fim. Sem narração: null.'),
  rosto: CorteSchema.nullable()
    .optional()
    .describe(
      "A caixa da cabeça de quem fala, do alto do cabelo ao queixo, em pixels do vídeo ORIGINAL, na cena que domina os trechos. Obrigatória no vídeo em pé (a plataforma corta em volta dela); null só quando ninguém fala para a câmera.",
    ),
  borrar: z
    .array(
      CorteSchema.extend({
        inicio: z.number().min(0).optional(),
        fim: z.number().positive().optional(),
      }),
    )
    .max(6)
    .optional()
    .describe(
      "Texto e marca de terceiro que aparecem no vídeo e devem sair desfocados: legenda gravada em outra língua, faixa de manchete, data, nome do programa. Em pixels do vídeo ORIGINAL; inicio e fim em segundos do vídeo original (o relógio dos trechos), sem eles a caixa vale o vídeo inteiro. Nunca sobre o rosto.",
    ),
  enquadramento: z
    .enum(["cheio", "quadrado"])
    .optional()
    .describe('"cheio" (o padrão): o vídeo cortado em 9:16 na tela toda. "quadrado": o vídeo 1:1 no meio, sobre ele mesmo desfocado, para o close fechado demais no 9:16.'),
});

export type TextoEntregue = z.infer<typeof TextoDoReelSchema>;

export const ESQUEMA_DO_REEL = z.toJSONSchema(TextoDoReelSchema, { io: "input" }) as Record<string, unknown>;

export type MaterialDoReel = {
  candidatoId: string;
  fonte: string;
  autor: string | null;
  permalink: string | null;
  titulo: string;
  legendaDeOrigem: string;
  historia: string | null;
  metricas: Record<string, unknown>;
  folhaUrl: string | null;
  original: PreparoDoReel["original"];
  corteProposto: PreparoDoReel["corte"];
  /** A fala do vídeo com tempo, quando o vídeo veio de canal (09/11/2026). */
  transcricao?: Segmento[] | null;
  /** O idioma da fala do canal: "en" exige trechos e legenda em português. */
  idioma?: "en" | "pt" | null;
  /** O crédito curto do canal ("Bloomberg"), que vai na legenda do post, nunca no vídeo. */
  credito?: string | null;
  /** Os cortes de cena do vídeo, em segundos (09/11/2026): o trecho começa e termina dentro da cena de quem fala. */
  cenas?: number[] | null;
  /** Da reprovação no painel, quando é uma reescrita. */
  reprovacao?: string;
  /** A voz do eua.journal está ligada no worker (09/12/2026): a tarefa oferece gancho e narração. */
  vozDisponivel?: boolean;
  /** O dono desligou a narração no projeto (11/12/2026): a manchete segura o Reel sozinha. */
  narracaoDesligada?: boolean;
};

export type DepsDaEscritaDoReel = {
  tarefas: TarefasStore;
  candidatos: CandidatosDeReel;
  env?: Record<string, string | undefined>;
};

const SYSTEM = [
  "Você escreve o texto de um Reel do eua.journal, publicação sobre os Estados Unidos para brasileiros.",
  "O vídeo é de outro perfil e vai ser recortado e posto no molde da marca; você escreve o que vai por cima dele e a legenda.",
  "Regras: português do Brasil, registro de jornal, zero emoji, zero hashtag, zero link, zero travessão.",
  "Só afirme o que o material diz: nome, número, data e lugar que não estão no material não entram.",
  "Linhas da manchete: curtas (até 30 caracteres cada), a do meio é a que muda tudo, sem ponto final.",
  "Legenda: o gancho é o lide (quem fez o quê, e quando); depois até 4 parágrafos curtos com o que o material sustenta. Não repita a manchete palavra por palavra.",
  "Molde: vídeo VERTICAL (mais alto que largo) é SEMPRE o molde B, tela cheia com a manchete simples; a moldura do A cortaria quase tudo. Molde A só para vídeo horizontal.",
  REGRA_DO_DOLAR,
].join("\n");

/*
 * O vídeo de canal com a fala transcrita (09/11/2026). Sempre o molde B, com a
 * manchete por 4 segundos e a legenda em português embaixo dela.
 */
const SYSTEM_DA_FALA = [
  "ESTE VÍDEO VEM DE UM CANAL DE NOTÍCIA, COM A FALA TRANSCRITA COM TEMPO (abaixo, em TRANSCRIÇÃO).",
  "Molde: sempre B.",
  "trechos: escolha o pedaço da FALA da pessoa que conta a notícia, 15 a 45 segundos somados; pode ser mais de um trecho (até 4), em ordem e sem sobreposição. Corte no começo e no fim de frase, pelos tempos da transcrição. Nada de vinheta, apresentador chamando o intervalo, ou plano sem ninguém falando.",
  "Só a pessoa da fala aparece: nada de apresentador, repórter, entrevistador, quem responde depois, nem imagem de apoio com narração por cima. Use os CORTES DE CENA: cada trecho começa depois de um corte e termina antes do corte seguinte quando a próxima cena mostra outra coisa; confira na folha de quadros quem aparece em cada cena. Pergunta do repórter fora de quadro pode ficar, legendada com \"Repórter:\".",
  "categoria (a etiqueta vermelha): a editoria ou o tema (POLÍTICA, ECONOMIA, TECNOLOGIA...). Nunca \"VÍDEO: BLOOMBERG\" nem o nome do veículo: crédito de vídeo e de imagem vai SÓ na legenda do post.",
  "legendas: a fala dos trechos traduzida para o português do Brasil, fiel ao que a pessoa disse (não resuma, não acrescente, não melhore), em pedaços de até 7 palavras, cada um com início e fim em segundos do Reel MONTADO: o 0 é o começo do primeiro trecho, e o segundo trecho começa onde o primeiro acaba. Sem sobreposição entre pedaços, sem travessão.",
  "A manchete e a legenda do post se apoiam na transcrição: nome, número e data que não estão nela, no título ou na descrição não entram.",
  'Marca de terceiro não aparece no vídeo: o corte proposto tira logotipo do canal, faixa de manchete, "LIVE" e relógio. Nenhum corte tira a cabeça de quem fala: na folha de quadros, a cabeça inteira fica dentro do amarelo, com folga acima do cabelo. Se o corte em 9:16 ficar fechado demais (só um pedaço do rosto), use enquadramento "quadrado". ENQUADRAMENTO, regra do dono (09/12/2026): o rosto de quem fala fica SEMPRE centralizado no corte, na horizontal, em todas as cenas que entram. O corte proposto é medido pelo movimento e pode cair no ombro do entrevistador ou na parede: confira na folha onde está o rosto em cada cena e mande o seu corte (em pixels do original) centrado nele, com a legenda gravada de quem publicou fora do quadro. Entrevista horizontal pede quase sempre o "quadrado". O PRIMEIRO quadro do Reel mostra a pessoa: trechos só das cenas em que ela aparece, nunca começando no entrevistador nem no plano aberto. O crédito do canal vai na legenda do post, que a plataforma escreve sozinha; não escreva crédito na legenda.',
].join("\n");

const SEGUNDOS_MINIMOS_DO_TRECHO = 15;
const SEGUNDOS_MAXIMOS_DO_TRECHO = 45;
const PALAVRAS_POR_LEGENDA = 8;

function linhaDaTranscricao(s: Segmento): string {
  return `[${s.inicio.toFixed(1)}-${s.fim.toFixed(1)}] ${s.texto}`;
}

/** A transcrição para o prompt, com teto de tamanho: o vídeo de canal tem até 4 minutos. */
function transcricaoDoPrompt(segmentos: Segmento[], teto = 14_000): string {
  const linhas: string[] = [];
  let total = 0;
  for (const s of segmentos) {
    const l = linhaDaTranscricao(s);
    if (total + l.length > teto) {
      linhas.push("[...]");
      break;
    }
    linhas.push(l);
    total += l.length + 1;
  }
  return linhas.join("\n");
}

/*
 * A voz do eua.journal (09/12/2026). Adaptado de `hook-writer`, de
 * charlie947/social-media-skills (MIT): o gancho abre uma lacuna com o
 * elemento mais forte do material, e a fala que vem depois paga a promessa.
 */
const SYSTEM_DA_VOZ = [
  "A VOZ DO EUA.JOURNAL ESTÁ DISPONÍVEL (campo narracao). Use quando ela ajuda, não em todo Reel.",
  'GANCHO (modo "gancho"): para vídeo de alguém falando que precisa de contexto (quem é, por que isso importa agora). De 6 a 22 palavras, 1 ou 2 frases curtas, faladas, com vírgula onde se respira. Abra com o elemento mais forte do material: o número mais específico, o que está em jogo, a contradição ou a consequência. A frase abre uma lacuna que a fala da pessoa fecha logo depois: nunca entregue a resposta no gancho e nunca prometa o que a fala não diz. A manchete na tela reforça o gancho sem repetir as mesmas palavras.',
  'NARRADO (modo "narrado"): só para vídeo SEM ninguém falando para a câmera (bastidores, cenas, imagens do lugar). De 30 a 95 palavras: a primeira frase é o gancho, depois o fato, o número e o que vem a seguir, em frases curtas. Escolha em trechos as cenas que casam com o que a voz diz, somando o tempo da narração (cerca de 2,6 palavras por segundo). Não mande legendas: a legenda do narrado é a própria narração.',
  "Vídeo que se explica sozinho (a pessoa já diz quem é e o que aconteceu nos primeiros segundos) vai sem narração: narracao null.",
  'PRONÚNCIA: a voz lê nome famoso em inglês do jeito certo na grafia original (Elon Musk, Donald Trump, Nvidia, Wall Street): escreva o nome como ele é e NÃO mande pronuncia para ele. Grafia abrasileirada inventada sai pior ("Mâsk" saiu "Mésk"). Use pronuncia só para nome raro que a voz leria como palavra portuguesa, com o mesmo número de palavras ("Powell" vira "Páuel", porque sem isso sai "Paulo"). Prefira frases curtas e palavras comuns: sigla que não se lê como palavra vai por extenso.',
  'Proibido na narração: saudação, "você não vai acreditar", "o segredo", pergunta retórica vazia, travessão, e qualquer nome, número ou data que não esteja no material. Pode abrir com uma indicação de tom entre colchetes, como [animado] ou [sério], conforme a notícia.',
].join("\n");

/*
 * As regras do dono para a manchete valem também na manchete do Reel
 * (15/12/2026): "Astra 6.3, da dona do ChatGPT" foi escrito numa tarefa que
 * nunca as recebia.
 */
function systemDoMaterial(m: MaterialDoReel): string {
  const fala = m.transcricao?.length ? `${SYSTEM}\n\n${SYSTEM_DA_FALA}` : SYSTEM;
  const base = `${fala}\n\nMANCHETE NA TELA. ${REGRAS_DO_DONO_PARA_A_MANCHETE}`;
  return m.vozDisponivel ? `${base}\n\n${SYSTEM_DA_VOZ}` : base;
}

function userDoReel(m: MaterialDoReel): string {
  return [
    `VÍDEO (${m.fonte}, de ${m.autor ?? "autor desconhecido"}): ${m.permalink ?? ""}`,
    `TÍTULO DE ORIGEM: ${m.titulo}`,
    `LEGENDA DE ORIGEM:\n${m.legendaDeOrigem || "(vazia)"}`,
    m.historia ? `A HISTÓRIA DO DIA COM QUE ELE CASOU (termômetro): ${m.historia}` : "",
    // O briefing do editor-chefe (11/12/2026): o Reel existe para responder a ele. Não entra no texto de origem da ancoragem.
    blocoDoAngulo(anguloDasMetricas(m.metricas)),
    // Os antiexemplos fixos da fundação (11/12/2026): o Reel do Cramer e o do Huang estão entre eles.
    blocoDosAntiexemplos(),
    `VÍDEO ORIGINAL: ${m.original.largura}x${m.original.altura}, ${Math.round(m.original.segundos)} s.`,
    `CORTE PROPOSTO (tira logotipo e legenda gravada de quem publicou): molde A ${JSON.stringify(m.corteProposto.a)}, molde B ${JSON.stringify(m.corteProposto.b)}.`,
    videoEmPe(m.original)
      ? "VÍDEO EM PÉ: no molde B não mande corte. Mande rosto (a caixa da cabeça de quem fala, na cena que domina os trechos): a plataforma corta em volta dela, com um zoom curto, para o rosto ficar no meio da largura e um pouco acima do meio da altura, com folga acima do cabelo. O logotipo parado no canto ela apaga sozinha."
      : "",
    "BORRAR, regra do dono (12/12/2026): texto de terceiro que muda durante o vídeo (legenda gravada em inglês, faixa de manchete do veículo, data, nome do programa) disputa com a nossa manchete e a nossa legenda. Olhe a folha de quadros e mande em borrar uma caixa para cada um que ficar dentro do corte, com inicio e fim quando ele só aparece num pedaço. Nunca sobre o rosto.",
    m.corteProposto.q ? `CORTE QUADRADO PROPOSTO (enquadramento "quadrado"): ${JSON.stringify(m.corteProposto.q)}.` : "",
    m.folhaUrl ? `A folha de quadros com o corte desenhado em amarelo está em ver_reel(${m.candidatoId}).` : "",
    m.folhaUrl ? escalaDaFolha(m.original) : "",
    m.credito ? `CANAL: ${m.credito} (o crédito "Vídeo: ${m.credito}" entra sozinho na legenda do post).` : "",
    m.cenas?.length ? `CORTES DE CENA (segundos do vídeo): ${m.cenas.map((c) => c.toFixed(2)).join(", ")}.` : "",
    m.transcricao?.length
      ? `TRANSCRIÇÃO (${m.idioma === "en" ? "inglês" : "português"}, transcrição automática, [início-fim] em segundos do vídeo):\n${transcricaoDoPrompt(m.transcricao)}`
      : "",
    m.narracaoDesligada
      ? "NARRAÇÃO DESLIGADA PELO DONO: não há voz. A manchete na tela segura o Reel sozinha: diga quem é (cargo ou empresa), o que fez e o fato, sem depender da fala para fazer sentido."
      : "",
    m.reprovacao ? `\nO DONO REPROVOU A VERSÃO ANTERIOR NO PAINEL. Corrija isto: ${m.reprovacao}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Pura: como ler a folha em pixels do original (12/12/2026). A folha mostra
 * cada quadro com 360 px de largura; rosto, borrar e corte são em pixels do
 * vídeo original. Sem a escala, a marcação sai do tamanho da miniatura.
 */
export function escalaDaFolha(o: { largura: number; altura: number; segundos: number }): string {
  const fator = Math.round((o.largura / 360) * 100) / 100;
  const t = segundosDaFolha(o.segundos);
  return [
    `COMO LER A FOLHA: são seis quadros, da esquerda para a direita e de cima para baixo, nos segundos ${t.map((s, i) => `${i + 1}≈${s}s`).join(", ")} do vídeo original.`,
    `Cada quadro aparece com 360 px de largura; o original tem ${o.largura}x${o.altura}. Multiplique o que medir na folha por ${fator}.`,
    `A grade branca divide cada quadro em 10x10: cada célula tem ${Math.round(o.largura / 10)} px de largura e ${Math.round(o.altura / 10)} px de altura no original. Conte as células para dar rosto e borrar.`,
  ].join(" ");
}

/** Pura: o briefing gravado no candidato pelo plano, se houver e se estiver bem formado. */
export function anguloDasMetricas(metricas: Record<string, unknown> | null | undefined): Angulo | null {
  const lido = AnguloSchema.safeParse(metricas?.angulo);
  return lido.success ? lido.data : null;
}

const LARGURA_MINIMA_DO_CORTE_B = 360;

export function materialDoCandidato(c: CandidatoDeReel, preparo: PreparoDoReel): MaterialDoReel {
  const canal = canalDoCandidato(c.metricas);
  return {
    candidatoId: c.id,
    fonte: c.fonte,
    autor: c.autor,
    permalink: c.permalink,
    titulo: c.titulo ?? "",
    legendaDeOrigem: (c.legenda ?? "").slice(0, 3000),
    historia: typeof c.metricas.historia === "string" ? c.metricas.historia : null,
    metricas: c.metricas,
    folhaUrl: preparo.folhaUrl,
    original: preparo.original,
    corteProposto: preparo.corte,
    ...(preparo.transcricao?.length ? { transcricao: preparo.transcricao } : {}),
    ...(preparo.idioma ? { idioma: preparo.idioma } : {}),
    ...(canal ? { credito: canal.credito } : {}),
    ...(preparo.cenas?.length ? { cenas: preparo.cenas } : {}),
  };
}

/** O material vira o pacote da ancoragem: o texto de origem é tudo o que o vídeo diz. */
export function pacoteDoMaterial(m: MaterialDoReel): PacoteFactual {
  return {
    verified_facts: [],
    people: m.autor ? [m.autor] : [],
    organizations: ["eua.journal"],
    places: [],
    dates: [],
    numbers: [],
    gaps: [],
    source_urls: m.permalink ? [m.permalink] : [],
    // A fala transcrita entra: no vídeo de canal, é ela que diz o fato.
    texto_de_origem: [m.titulo, m.legendaDeOrigem, m.historia ?? "", ...(m.transcricao ?? []).map((s) => s.texto)].join("\n"),
  };
}

export async function abrirEscritaDoReel(
  projectId: string,
  data: string,
  material: MaterialDoReel,
  tarefas: TarefasStore,
  env: Record<string, string | undefined> = process.env,
  opcoes: { narracao?: boolean } = {},
): Promise<Tarefa> {
  const desligada = opcoes.narracao === false;
  material = { ...material, vozDisponivel: vozConfigurada(env) && !desligada, ...(desligada ? { narracaoDesligada: true } : {}) };
  return tarefas.abrir({
    projectId,
    editionDate: data,
    tipo: TIPO_DA_ESCRITA_DO_REEL,
    chave: material.candidatoId,
    instrucao: { system: systemDoMaterial(material), user: userDoReel(material), orientacao: "Responda SÓ com o JSON do esquema." },
    material: material as unknown as Record<string, unknown>,
    esquema: ESQUEMA_DO_REEL,
  });
}

const arred = (n: number) => Math.round(n * 100) / 100;

/**
 * Pura: os trechos e as legendas da fala (09/11/2026). Devolve os motivos do
 * reparo, vazio quando está tudo certo. O vídeo em inglês exige os dois: sem
 * legenda, o leitor brasileiro não entende a fala.
 */
export function conferirTrechosELegendas(
  t: { trechos?: Array<{ inicio: number; fim: number }>; legendas?: Array<{ inicio: number; fim: number; texto: string }> },
  material: Pick<MaterialDoReel, "original" | "transcricao" | "idioma"> & Partial<Pick<MaterialDoReel, "cenas">>,
  narrado = false,
): string[] {
  const motivos: string[] = [];
  const trechos = t.trechos ?? [];
  const legendas = t.legendas ?? [];
  const duracao = material.original.segundos;

  if (material.idioma === "en" && !narrado) {
    if (!trechos.length) motivos.push("[TRECHO] o vídeo é em inglês: escolha os trechos da fala (trechos), de 15 a 45 s somados");
    if (!legendas.length) motivos.push("[LEGENDA_PT] o vídeo é em inglês: a fala precisa da legenda em português (legendas)");
  }

  let total = duracao;
  if (trechos.length) {
    total = 0;
    trechos.forEach((x, i) => {
      if (x.fim <= x.inicio) motivos.push(`[TRECHO] o trecho ${i + 1} termina antes de começar (${x.inicio} a ${x.fim})`);
      if (x.fim > duracao + 0.05) motivos.push(`[TRECHO] o trecho ${i + 1} passa do fim do vídeo (${Math.round(duracao)} s)`);
      if (x.fim - x.inicio < 1.5) motivos.push(`[TRECHO] o trecho ${i + 1} tem menos de 1,5 s`);
      const anterior = trechos[i - 1];
      if (anterior && x.inicio < anterior.fim - 0.01) motivos.push(`[TRECHO] o trecho ${i + 1} começa antes do fim do anterior: em ordem e sem sobreposição`);
      total += Math.max(0, Math.min(x.fim, duracao) - x.inicio);
    });
    if (total < SEGUNDOS_MINIMOS_DO_TRECHO - 0.5 || total > SEGUNDOS_MAXIMOS_DO_TRECHO + 0.5) {
      motivos.push(`[TRECHO] os trechos somam ${total.toFixed(1)} s; o Reel da fala tem de ${SEGUNDOS_MINIMOS_DO_TRECHO} a ${SEGUNDOS_MAXIMOS_DO_TRECHO} s`);
    }
    /*
     * Só a cena de quem fala (09/11/2026): troca de cena a menos de 0,7 s da
     * borda do trecho quer dizer um pedaço da cena vizinha (apresentador,
     * entrevistador, quem responde). Volta ao Claude com o tempo certo, em vez
     * de ajustar sozinho, porque mexer na borda desloca as legendas.
     */
    const cenas = material.cenas ?? [];
    if (cenas.length) {
      const ajustados = ajustarAosCortesDeCena(trechos, cenas);
      trechos.forEach((x, i) => {
        const a = ajustados[i];
        if (a.inicio !== x.inicio) {
          motivos.push(`[CENA] o trecho ${i + 1} começa em ${x.inicio} s, e a cena muda em ${(a.inicio - 0.04).toFixed(2)} s: comece em ${a.inicio} s e refaça os tempos das legendas`);
        }
        if (a.fim !== x.fim) {
          motivos.push(`[CENA] o trecho ${i + 1} termina em ${x.fim} s, e a cena muda em ${(a.fim + 0.04).toFixed(2)} s: termine em ${a.fim} s`);
        }
      });
    }
    // Só a FALA: pelo menos metade de cada trecho tem de cair em segmento da transcrição.
    // No narrado (09/12/2026) o vídeo é de cena: a fala original fica de fundo, e a regra não vale.
    const falas = narrado ? [] : (material.transcricao ?? []);
    if (falas.length) {
      trechos.forEach((x, i) => {
        const coberto = falas.reduce((s, f) => s + Math.max(0, Math.min(f.fim, x.fim) - Math.max(f.inicio, x.inicio)), 0);
        if (x.fim > x.inicio && coberto / (x.fim - x.inicio) < 0.5) {
          motivos.push(`[TRECHO] o trecho ${i + 1} (${x.inicio} a ${x.fim}) quase não tem fala na transcrição`);
        }
      });
    }
  }

  legendas.forEach((l, i) => {
    const n = i + 1;
    const texto = l.texto.trim();
    if (!texto) motivos.push(`[LEGENDA_PT] a legenda ${n} está vazia`);
    if (/[\u2014\u2013]/.test(texto)) motivos.push(`[TRAVESSAO] a legenda ${n} tem travessão`);
    if (texto.split(/\s+/).filter(Boolean).length > PALAVRAS_POR_LEGENDA) {
      motivos.push(`[LEGENDA_PT] a legenda ${n} passa de ${PALAVRAS_POR_LEGENDA - 1} palavras: divida em pedaços menores`);
    }
    if (l.fim <= l.inicio) motivos.push(`[LEGENDA_PT] a legenda ${n} termina antes de começar`);
    if (l.fim > total + 0.25) motivos.push(`[LEGENDA_PT] a legenda ${n} termina em ${l.fim} s, depois do fim do Reel (${total.toFixed(1)} s): os tempos são do Reel montado`);
    const anterior = legendas[i - 1];
    if (anterior && l.inicio < anterior.fim - 0.05) motivos.push(`[LEGENDA_PT] a legenda ${n} começa antes de a ${n - 1} terminar`);
  });
  return motivos;
}

/*
 * A etiqueta vermelha é a editoria ou o tema, nunca o crédito (09/11/2026,
 * regra do dono depois de dois Reels do Trump com "VÍDEO: CBS NEWS" e "VÍDEO:
 * BLOOMBERG" na etiqueta). Crédito de vídeo e de imagem mora só na legenda.
 */
const VEICULOS_NA_ETIQUETA =
  /\b(v[ií]deo|foto|imagem|cr[eé]dito|bloomberg|cbs|cnbc|cnn|fox|nbc|abc|c-span|reuters|ap|afp|getty|youtube|globonews|jovem pan|60 minutes)\b/i;

export function conferirEtiqueta(categoria: string, credito?: string | null): string[] {
  const c = categoria.trim();
  const temCredito = Boolean(credito?.trim()) && c.toLowerCase().includes(credito!.trim().toLowerCase());
  if (VEICULOS_NA_ETIQUETA.test(c) || temCredito) {
    return [`[ETIQUETA] "${c}" é crédito ou nome de veículo: a etiqueta é a editoria ou o tema (POLÍTICA, ECONOMIA, TECNOLOGIA); o crédito vai só na legenda do post`];
  }
  return [];
}

/** Pura: as guardas do texto. Devolve o texto pronto ou os motivos do reparo. */
export function conferirTextoDoReel(
  bruto: unknown,
  material: MaterialDoReel,
): { ok: true; texto: Omit<TextoDoReel, "tarefaId"> } | { ok: false; motivos: string[] } {
  const lido = TextoDoReelSchema.safeParse(bruto);
  if (!lido.success) return { ok: false, motivos: [`a resposta não cabe no esquema: ${lido.error.message.slice(0, 500)}`] };
  const lidoLimpo = limparVicios(lido.data);
  /*
   * Vídeo vertical é sempre o molde B (decisão do dono, 29/10/2026): na
   * moldura do A, um 9:16 vira um recorte do meio, e o Reel do Trump saiu só
   * com metade do rosto. É regra de formato, então é aplicada aqui, e não
   * devolvida ao Claude como reparo.
   *
   * A exceção é o vertical que só embrulha um vídeo horizontal (30/10/2026):
   * o perfil de notícia põe o vídeo deitado no meio, com o próprio logotipo e
   * título em cima. O corte do A já acha esse retângulo; no B, tela cheia, a
   * marca do outro perfil ia junto.
   */
  const vertical = material.original.altura > material.original.largura;
  const a = material.corteProposto.a;
  const embrulhaHorizontal = Boolean(a && a.largura > a.altura);
  // O vídeo de canal é sempre o molde B (09/11/2026): a regra do Reel de vídeo, e a legenda da fala é desenhada nele.
  const deCanal = Boolean(material.idioma);
  const forcado =
    (deCanal || (vertical && !embrulhaHorizontal)) && lidoLimpo.molde === "a" ? { ...lidoLimpo, molde: "b" as const, corte: null } : lidoLimpo;
  /*
   * Em pé, o molde B não aceita o corte do Claude (10/11/2026: o corte que fugia
   * do logotipo tirava a cabeça). Desde 12/12/2026 o corte sai do rosto que o
   * Claude marca (`corteNoRosto`), e sem rosto o vídeo entra inteiro.
   */
  const o = material.original;
  const emPeCheio = videoEmPe(o) && forcado.molde === "b" && forcado.enquadramento !== "quadrado";
  const rosto = forcado.rosto ?? null;
  const rostoOk = Boolean(rosto && rostoValido(rosto, o));
  const t = emPeCheio ? { ...forcado, corte: null } : forcado;
  const corteDoRosto = emPeCheio && rosto && rostoOk ? corteNoRosto(rosto, o, undefined, LARGURA_MINIMA_DO_CORTE_B) : null;

  const manchete = t.linhas.join(" ").replace(/\s+/g, " ").trim();
  const corpo = [t.legenda.gancho, ...t.legenda.paragrafos].map((p) => p.trim()).filter(Boolean).join("\n\n");
  const motivos: string[] = [];

  if (/[—–]/.test(`${manchete} ${corpo} ${t.rotulo} ${t.categoria}`)) motivos.push("[TRAVESSAO] travessão não entra; use vírgula, dois-pontos ou frase nova");
  if (t.destaque >= t.linhas.length) motivos.push(`[DESTAQUE] a linha ${t.destaque} não existe`);

  const narracao = t.narracao ?? null;
  if (narracao && !material.vozDisponivel) {
    motivos.push("[NARRACAO] a voz do eua.journal não está ligada: mande narracao null");
  }
  if (narracao) motivos.push(...conferirNarracao(narracao));
  if (narracao?.modo === "narrado" && t.legendas?.length) {
    motivos.push("[NARRACAO] no narrado a legenda é a própria narração: não mande legendas");
  }
  const ancoragem = validarAncoragem(`${manchete}\n${corpo}${narracao ? `\n${narracao.texto.replace(/\[[^\]]*\]/g, " ")}` : ""}`, pacoteDoMaterial(material));
  for (const c of ancoragem.naoSustentadas.filter((x) => x.severidade === "bloqueio")) {
    motivos.push(`[SEM_LASTRO] "${c.valor}" (${c.onde}) não está no material do vídeo`);
  }
  for (const p of conferirFormaDaLegenda(corpo, manchete)) motivos.push(`[LEGENDA] ${p.detalhe}`);
  motivos.push(...conferirTrechosELegendas(t, material, narracao?.modo === "narrado"));
  motivos.push(...conferirEtiqueta(t.categoria, material.credito));

  if (rosto && !rostoOk) motivos.push(`[ROSTO] a caixa do rosto passa do vídeo (${o.largura}x${o.altura}) ou é pequena demais`);
  if (emPeCheio && forcado.rosto === undefined && narracao?.modo !== "narrado") {
    motivos.push("[ROSTO] vídeo em pé: mande rosto, a caixa da cabeça de quem fala em pixels do original (null só se ninguém fala para a câmera)");
  }
  const borrar = caixasParaBorrar(t.borrar ?? [], o);
  borrar.forEach((c, i) => {
    if (c.inicio !== undefined && c.fim !== undefined && c.fim <= c.inicio) motivos.push(`[BORRAR] a caixa ${i + 1} termina antes de começar`);
    if (c.largura * c.altura > 0.35 * o.largura * o.altura) motivos.push(`[BORRAR] a caixa ${i + 1} cobre mais de um terço do vídeo: marque só o texto`);
    if (rosto && rostoOk && caixasSeTocam(c, rosto)) motivos.push(`[BORRAR] a caixa ${i + 1} encosta no rosto: desfoque nunca passa pela cabeça de quem fala`);
  });

  if (t.corte) {
    if (t.corte.x + t.corte.largura > o.largura || t.corte.y + t.corte.altura > o.altura) {
      motivos.push(`[CORTE] o corte passa do vídeo (${o.largura}x${o.altura})`);
    }
  }
  /*
   * Recorte pequeno esticado (10/12/2026): o Reel da Câmara usou 220x390 px de
   * um vídeo de 720p, esticado quase cinco vezes para 1080x1920, e o deputado
   * saiu borrado. Na tela cheia do molde B, o recorte tem pelo menos 360 px de
   * largura (três vezes de ampliação); menor que isso, use o "quadrado".
   */
  const corteEfetivo =
    t !== forcado ? null : (t.corte ?? (t.enquadramento === "quadrado" ? null : material.corteProposto[t.molde]));
  if (corteEfetivo && t.molde === "b" && t.enquadramento !== "quadrado" && corteEfetivo.largura < LARGURA_MINIMA_DO_CORTE_B) {
    motivos.push(
      `[CORTE] o recorte tem ${corteEfetivo.largura} px de largura e seria esticado para 1080 (fica borrado); use enquadramento "quadrado" ou um corte com pelo menos ${LARGURA_MINIMA_DO_CORTE_B} px`,
    );
  }
  if (motivos.length) return { ok: false, motivos };

  return {
    ok: true,
    texto: {
      molde: t.molde,
      rotulo: t.rotulo.toUpperCase(),
      linhas: t.linhas,
      destaque: t.destaque,
      categoria: t.categoria.toUpperCase(),
      manchete,
      legenda: corpo,
      corte:
        t !== forcado
          ? corteDoRosto
          : (t.corte ?? (t.enquadramento === "quadrado" ? (material.corteProposto.q ?? null) : material.corteProposto[t.molde])),
      ...(rosto && rostoOk ? { rosto } : {}),
      ...(borrar.length ? { borrar } : {}),
      ...(t.trechos?.length ? { trechos: t.trechos.map((x) => ({ inicio: arred(x.inicio), fim: arred(x.fim) })) } : {}),
      ...(t.legendas?.length
        ? { legendas: t.legendas.map((l) => ({ inicio: arred(l.inicio), fim: arred(l.fim), texto: l.texto.trim() })) }
        : {}),
      ...(t.enquadramento ? { enquadramento: t.enquadramento } : {}),
      ...(narracao
        ? { narracao: { modo: narracao.modo, texto: narracao.texto.trim(), ...(narracao.pronuncia?.length ? { pronuncia: narracao.pronuncia } : {}) } }
        : {}),
    },
  };
}

export type DesfechoDoReel =
  | { ok: true; desfecho: "pronto"; candidatoId: string; aviso: string }
  | { ok: true; desfecho: "reparar"; tarefa: Tarefa; motivos: string[] }
  | { ok: true; desfecho: "descartado"; candidatoId: string; motivos: string[] };

export async function entregarEscritaDoReel(
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  deps: DepsDaEscritaDoReel,
): Promise<DesfechoDoReel> {
  const material = tarefa.material as unknown as MaterialDoReel;
  const conferido = conferirTextoDoReel(resultado, material);
  if (conferido.ok) {
    await deps.tarefas.entregar(tarefa.id, resultado, quem);
    await deps.candidatos.salvarTexto(material.candidatoId, { ...conferido.texto, tarefaId: tarefa.id });
    return {
      ok: true,
      desfecho: "pronto",
      candidatoId: material.candidatoId,
      aviso: "Texto aceito. O worker renderiza o Reel em alguns minutos e o põe na fila; acompanhe com ver_reel.",
    };
  }

  /*
   * O teto conta as entregas recusadas DESTA rodada, guardado na instrução: a
   * reprovação no painel zera, e `tentativas` (que conta tudo, desde a primeira
   * versão) descartaria a reescrita na primeira recusa.
   */
  const reparos = Number((tarefa.instrucao as { reparos?: unknown }).reparos ?? 0);
  if (reparos < maximoDeReparos(deps.env ?? process.env)) {
    const pedido = await deps.tarefas.pedirReparo(tarefa.id, resultado, conferido.motivos, quem, {
      ...tarefa.instrucao,
      reparos: reparos + 1,
    });
    return { ok: true, desfecho: "reparar", tarefa: pedido, motivos: conferido.motivos };
  }
  await deps.tarefas.cancelar(tarefa.id, conferido.motivos);
  await deps.candidatos.encerrar(material.candidatoId, "descartada", `texto recusado depois dos reparos: ${conferido.motivos.join("; ")}`);
  return { ok: true, desfecho: "descartado", candidatoId: material.candidatoId, motivos: conferido.motivos };
}

/**
 * A reprovação do Reel no painel volta para o Claude (fase 4): a mesma tarefa
 * reaberta em `reparar`, com o motivo do dono no pedido. A terceira reprovação
 * descarta, pela regra da fila.
 */
export async function reabrirEscritaDoReel(
  candidato: CandidatoDeReel,
  motivo: string,
  deps: Pick<DepsDaEscritaDoReel, "tarefas" | "candidatos">,
): Promise<Tarefa | null> {
  const tarefaId = candidato.texto?.tarefaId;
  const tarefa = tarefaId ? await deps.tarefas.porId(tarefaId) : null;
  if (!tarefa || !candidato.preparo) return null;
  // A chave da narração da tarefa original vale na refação (11/12/2026).
  const desligada = Boolean((tarefa.material as { narracaoDesligada?: unknown }).narracaoDesligada);
  const material: MaterialDoReel = {
    ...materialDoCandidato(candidato, candidato.preparo),
    reprovacao: motivo,
    vozDisponivel: vozConfigurada() && !desligada,
    ...(desligada ? { narracaoDesligada: true } : {}),
  };
  await deps.candidatos.reabrir(candidato.id, `reprovado no painel: ${motivo}`);
  return deps.tarefas.pedirReparo(tarefa.id, tarefa.resultado, [`[PAINEL] ${motivo}`], "painel", {
    system: systemDoMaterial(material),
    user: userDoReel(material),
    orientacao: "Responda SÓ com o JSON do esquema.",
    reparos: 0,
  });
}
