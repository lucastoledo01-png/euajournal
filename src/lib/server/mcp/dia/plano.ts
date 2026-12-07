import { z } from "zod";
import type { Project } from "@/lib/server/projects";
import { cadenciaDoProjeto } from "@/lib/server/cadencia";
import { nomesDoTitulo } from "@/lib/server/editorial/termometro";
import { FAMOSOS_PARA_O_PUBLICO_BRASILEIRO } from "@/lib/server/social/manchete-com-contexto";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import type { CandidatoDeReel } from "@/lib/server/social/reels/candidatos";
import type { Tarefa, TarefasStore } from "../tarefas-store";
import { FORMATOS_DO_POST, type ItensDoPlano, type PlanoDoDia, type PlanosStore } from "./plano-store";

/**
 * O plano do dia (29/10/2026): o Claude propõe quais pautas viram newsletter,
 * matéria, post e Reel, a plataforma confere as regras que não dependem de
 * gosto, e o dono aprova no painel. Só o aprovado é produzido.
 *
 * O calor aqui é léxico, sem vetor (zero OpenAI no motor Claude): quantos
 * veículos diferentes publicaram, nas últimas 24 horas, título com dois nomes
 * próprios em comum com o da pauta. Mais grosso que o cosseno da esteira, e
 * suficiente para o Claude saber o que está todo mundo falando.
 */

export const TIPO_DO_PLANO = "propor_plano" as const;

export const ItensDoPlanoSchema = z.object({
  newsletter: z.array(z.string()).default([]),
  artigos: z.array(z.string()).default([]),
  posts: z.array(z.string()).default([]),
  reels: z.array(z.string()).default([]),
  porque: z.record(z.string(), z.string()).default({}),
  cenas: z
    .record(z.string(), z.object({ consulta: z.string().min(2), objeto: z.string().default("") }))
    .default({})
    .describe("Para cada storyId do plano: a busca em inglês de uma foto de contexto (sem pessoa identificável nem texto) e o objeto em português."),
  formatos: z
    .record(z.string(), z.enum(FORMATOS_DO_POST))
    .default({})
    .describe("Para cada storyId de `posts`: \"carrossel\" (notícia em slides com fotos). Desde 02/12/2026 todo post de notícia é carrossel; o Reel é só de vídeo de verdade, em `reels`."),
});

const ESQUEMA = z.toJSONSchema(ItensDoPlanoSchema, { io: "input" }) as Record<string, unknown>;

export type PautaDoPlano = {
  storyId: string;
  titulo: string;
  fonte: string | null;
  publicadoEm: string | null;
  eixo: string | null;
  pais: string | null;
  relevancia: number | null;
  veiculos: number;
  /** Três veículos ou mais contando o mesmo fato: a pauta que está todo mundo falando. */
  quente?: boolean;
  resumo: string;
  /** De uma fonte que o dono pôs na frente (`settings.fontes_prioritarias`); o número é a ordem na lista, maior primeiro. */
  prioritaria?: boolean | number;
  /** O fato liga o Brasil aos EUA. Ver `interesseDoPublico`. */
  brasil?: boolean;
  /** O fato é só do Brasil, sem os EUA nele: não serve ao perfil. */
  soBrasil?: boolean;
  /** Uma pessoa conhecida do grande público brasileiro está no fato. */
  famoso?: boolean;
  /**
   * A primeira notícia com os mesmos nomes nos últimos dias (ISO), quando é de
   * antes de ontem (04/12/2026): o caso Buffett, morte de 01/12 voltando em
   * 04/12 por um perfil de hoje.
   */
  assuntoDesde?: string;
};

export type MaterialDoPlano = {
  data: string;
  volumes: { newsletter: { minimo: number; maximo: number }; artigos: number; instagram: number };
  pautas: PautaDoPlano[];
  reels: Array<{ id: string; fonte: string; autor: string | null; titulo: string | null; nota: number; link: string | null; publicado?: string | null; pauta?: string }>;
  jaUsadas: { newsletter: string[]; artigos: string[]; instagram: string[] };
  /** O que já foi ao feed nos últimos dias (manchete ou primeira linha da legenda): nem pauta nem vídeo repete. */
  noPerfil?: string[];
  reprovacao?: string;
};

/** Pura: quantos veículos diferentes contam o mesmo fato, pelos nomes do título. */
export function veiculosLexicos(titulo: string, doDia: Array<{ titulo: string; dominio: string }>): number {
  const nomes = nomesDoTitulo(titulo);
  if (nomes.size === 0) return 0;
  const dominios = new Set<string>();
  for (const m of doDia) {
    const comuns = [...nomesDoTitulo(m.titulo)].filter((n) => nomes.has(n)).length;
    if (comuns >= Math.min(2, nomes.size) && m.dominio) dominios.add(m.dominio);
  }
  return dominios.size;
}

export const VEICULOS_DA_PAUTA_QUENTE = 3;

/** Quanto tempo um assunto pode ter antes de virar "requentado": hoje e ontem. */
export const IDADE_DO_ASSUNTO_FRESCO_H = 36;

/*
 * Pura: a primeira vez que os nomes do título apareceram na coleta, quando é
 * de antes da janela de hoje e ontem (04/12/2026). A morte de Warren Buffett
 * saiu em 01/12, e em 04/12 a Bloomberg Línea publicou "a vida simples do
 * bilionário": a régua de 36 horas olhava a data da MATÉRIA, que era de hoje,
 * e não a do FATO. Com os mesmos nomes do título (a mesma régua de
 * `veiculosLexicos`), a notícia mais antiga diz desde quando o assunto corre.
 * É informação para o editor, não veto: o Jensen depondo hoje tem nomes de
 * duas semanas atrás e um fato novo.
 */
export function assuntoDesde(
  titulo: string,
  historico: Array<{ titulo: string; publicadoEm: string }>,
  agora: Date = new Date(),
): string | null {
  const nomes = nomesDoTitulo(titulo);
  if (nomes.size === 0) return null;
  let maisAntiga: string | null = null;
  for (const h of historico) {
    if (!h.publicadoEm) continue;
    const comuns = [...nomesDoTitulo(h.titulo)].filter((n) => nomes.has(n)).length;
    if (comuns < Math.min(2, nomes.size)) continue;
    if (!maisAntiga || h.publicadoEm < maisAntiga) maisAntiga = h.publicadoEm;
  }
  if (!maisAntiga) return null;
  const horas = (agora.getTime() - Date.parse(maisAntiga)) / 3_600_000;
  return horas > IDADE_DO_ASSUNTO_FRESCO_H ? maisAntiga : null;
}

/*
 * As duas regras do dono de 04/12/2026, em texto, lidas pelo plano e pelo
 * complemento. A pauta tem de mexer com dinheiro, poder, carreira, negócio,
 * custo de vida ou a relação Brasil e EUA; curiosidade e anedota não entram
 * nem para completar o dia.
 */
export const REGRA_DA_RELEVANCIA =
  "O QUE NÃO ENTRA NEM PARA COMPLETAR O DIA (regra do dono, 04/12/2026): curiosidade e anedota sem efeito na vida, no bolso ou na carreira de quem sonha com os EUA. " +
  "Folclore e bicho (o Pé-Grande, o jacaré no jogo), ritual e brincadeira de político (o perdão do peru de Ação de Graças), discurso ou homenagem de celebridade sem consequência (atriz discursando na Calçada da Fama), " +
  "detalhe de conteúdo de filme, série ou jogo. O NEGÓCIO por trás entra: o faturamento da Rockstar com GTA, Miami transformada para o lançamento do jogo, a bilheteria que move uma empresa. " +
  "A pergunta é sempre: isto muda dinheiro, poder, trabalho, custo de vida ou a relação Brasil e EUA? Se não, fica de fora, mesmo QUENTE e mesmo com gente conhecida. " +
  "ENTRETENIMENTO (07/12/2026, depois de o dono retirar a bilheteria de um filme que \"ninguém conhece\"): filme, série, música e celebridade só entram quando o nome é conhecido do brasileiro comum (Taylor Swift, Marvel, Netflix, um Oscar) E há fato grande (recorde, compra, demissão, processo). " +
  "Ranking semanal de bilheteria, estreia de franquia de nicho e premiere com elenco jovem ficam de fora, mesmo liderando nos EUA. Na dúvida, a pergunta é: um brasileiro que não acompanha cinema reconheceria o nome? Se não, fica de fora.";

export const REGRA_DO_ASSUNTO_ANTIGO =
  "ASSUNTO DESDE dd/mm quer dizer que os mesmos nomes já estavam no noticiário antes de ontem. A pauta só entra se trouxer um FATO NOVO de hoje (um depoimento, uma decisão, um número novo). " +
  "Perfil, retrospectiva, homenagem, \"a vida de\", \"o que se sabe\" e repercussão de um fato de dias atrás não são fato novo: ficam de fora (a morte de Warren Buffett foi em 01/12, e o perfil da vida dele publicado em 04/12 não entra).";

/*
 * O que o público do perfil quer ver (auditoria do Instagram de 02/12/2026).
 * Medido em 124 posts de 26/10 a 02/12: o Brasil nos EUA (Flávio e Eduardo
 * nos EUA, Trump falando do Brasil, Rubio e Lula, dólar) tinha mediana de
 * 2.266 views e era 52% do feed; depois de 10/11 virou 9%, e o lugar foi
 * para notícia de empresa americana sem rosto, com mediana de 265. A conta
 * caiu de 8 a 22 mil de alcance por dia para menos de 2 mil. Contar veículos
 * favorece justamente a notícia de mercado americano, que todo veículo dá;
 * por isso o peso da pauta passou a somar o Brasil e a gente conhecida.
 */
const GANCHO_DO_BRASIL =
  /\b(brasil|brasileir[oa]s?|lula|bolsonaro|moraes|stf|planalto|itamaraty|ibovespa|petrobras|embraer|bradesco|haddad|alckmin|tarcisio|caiado|pix|reais)\b|r\$/;

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/*
 * O perfil é um jornal dos EUA (02/12/2026, regra do dono): o Brasil só vale
 * quando o fato o liga aos Estados Unidos. Notícia só do Brasil (STF, briga
 * política interna, Congresso) não entra, nem com gente conhecida no centro.
 */
const GANCHO_DOS_EUA =
  /\b(eua|estados unidos|american[oa]s?|washington|casa branca|trump|vance|rubio|biden|obama|fed|federal reserve|wall street|nasdaq|nova york|nova iorque|miami|florida|california|texas|vale do silicio|dolar|musk|bezos|zuckerberg|tesla|spacex|nvidia|apple|google|amazon|meta|openai|microsoft)\b|us\$/;

/** Pura: se o fato liga o Brasil aos EUA, se é só do Brasil, e se tem gente conhecida no centro. */
export function interesseDoPublico(
  titulo: string,
  resumo = "",
): { brasil: boolean; soBrasil: boolean; famoso: boolean } {
  const texto = semAcento(`${titulo} ${resumo.slice(0, 240)}`);
  const doBrasil = GANCHO_DO_BRASIL.test(texto);
  const dosEua = GANCHO_DOS_EUA.test(texto);
  const soBrasil = doBrasil && !dosEua;
  // O nome inteiro da lista, ou o sobrenome que sozinho identifica ("Musk", "Trump").
  // Sobrenome solto da lista não vale: "Francisco" casaria "São Francisco".
  // A régua de palavras não vê os EUA em todo fato que os tem ("Flávio abraça
  // Jim Caviezel" foi nos EUA e rendeu 10 mil views): SÓ BRASIL é um alerta
  // para o Claude conferir no resumo, e por isso desce pouco e não apaga a fama.
  const famoso =
    FAMOSOS_PARA_O_PUBLICO_BRASILEIRO.some((f) => texto.includes(semAcento(f))) || SOBRENOME_FAMOSO.test(texto);
  return { brasil: doBrasil && dosEua, soBrasil, famoso };
}

const SOBRENOME_FAMOSO =
  /\b(trump|biden|obama|musk|bezos|zuckerberg|buffett|putin|milei|zelensky|netanyahu|macron|lula|bolsonaro|moraes|haddad|alckmin|swift|altman|huang)\b/;

/**
 * Pura: o peso da pauta na ordem. Veículos contam até 6; o Brasil ligado aos
 * EUA vale 4, a gente conhecida 2, e o fato sem os EUA à vista perde 3.
 */
export function pesoDaPauta(p: Pick<PautaDoPlano, "veiculos" | "brasil" | "soBrasil" | "famoso">): number {
  return Math.min(p.veiculos, 6) + (p.brasil ? 4 : 0) + (p.famoso ? 2 : 0) - (p.soBrasil ? 3 : 0);
}

/** Pura: a ordem das pautas no plano e no complemento. Fonte prioritária, depois o peso, depois a nota. */
export function ordemDasPautas(a: PautaDoPlano, b: PautaDoPlano): number {
  return (
    Number(b.prioritaria ?? 0) - Number(a.prioritaria ?? 0) ||
    pesoDaPauta(b) - pesoDaPauta(a) ||
    (b.relevancia ?? 0) - (a.relevancia ?? 0)
  );
}

/** Pura: as marcas da pauta na lista que o Claude lê. */
export function marcasDaPauta(p: PautaDoPlano): string {
  const desde = p.assuntoDesde ? ` | ASSUNTO DESDE ${p.assuntoDesde.slice(8, 10)}/${p.assuntoDesde.slice(5, 7)}` : "";
  return `${desde}${p.quente ? " | QUENTE" : ""}${p.brasil ? " | BRASIL E EUA" : ""}${p.soBrasil ? " | SÓ BRASIL" : ""}${p.famoso ? " | GENTE CONHECIDA" : ""}${p.prioritaria ? " | FONTE PRIORITÁRIA" : ""}`;
}
/*
 * O feed é vídeo e carrossel (10/11/2026, decisão do dono): a imagem estática
 * saiu, e o dia levava de 1 a 2 carrosséis, com o resto em Reel de foto.
 *
 * 02/12/2026, depois do benchmark do Not Journal (150 posts: 74% carrossel,
 * 25% vídeo de verdade, nenhum Reel de foto com música): todo post de notícia
 * é carrossel, e o Reel fica para o vídeo de verdade, em `reels`. O carrossel
 * mais curto (capa, um passo e o fechamento) serve à pauta de pouco material,
 * então não há pauta que exija o Reel de foto. Ele só aparece como rede,
 * quando o carrossel não fecha (`agendar.ts`).
 */
export const FORMATO_DO_POST_DE_NOTICIA = "carrossel" as const;

/** Pura: todo post de notícia é carrossel (02/12/2026). Vale no plano e no complemento. */
export function motivosDeFormato(posts: string[], formatos: Record<string, string>): string[] {
  const motivos: string[] = [];
  for (const id of posts) {
    const f = formatos[id];
    if (!f) motivos.push(`formatos: falta o formato do post ${id} ("carrossel")`);
    else if (f !== FORMATO_DO_POST_DE_NOTICIA) {
      motivos.push(
        `formatos: ${id} está em "${f}"; todo post de notícia sai em "carrossel" (o carrossel curto, capa, um passo e o fechamento, serve à pauta de pouco material). O Reel é só de vídeo de verdade, em \`reels\``,
      );
    }
  }
  return motivos;
}

/*
 * Vídeo primeiro (09/11/2026, pedido do dono): o Reel de vídeo, a fala da
 * pessoa legendada, é o formato que mais rende. Com vídeo sugerido, o plano
 * leva até 2 deles, sem passar dos vídeos que existem e deixando ao menos uma
 * vaga do Instagram para os posts.
 */
export const REELS_DE_VIDEO_POR_DIA = 2;

export function minimoDeReelsDeVideo(sugeridos: number, tetoDoInstagram: number): number {
  return Math.max(0, Math.min(REELS_DE_VIDEO_POR_DIA, sugeridos, tetoDoInstagram - 1));
}

/**
 * Pura: quantas peças o Instagram do dia leva (10/11/2026, "pelo menos 5"): o
 * teto da cadência, ou menos quando não há pauta nova nem vídeo para tanto.
 */
export function minimoDoInstagram(
  material: Pick<MaterialDoPlano, "volumes" | "pautas" | "reels" | "jaUsadas">,
  videosQueServem = material.reels.length,
): number {
  const novas = material.pautas.filter((p) => !material.jaUsadas.instagram.includes(p.storyId)).length;
  return Math.min(material.volumes.instagram, novas + Math.min(videosQueServem, REELS_DE_VIDEO_POR_DIA));
}

export function pautaDoPlano(
  c: CandidataPersistida,
  doDia: Array<{ titulo: string; dominio: string }>,
  publicadoEm: string | null,
  prioritaria: boolean | number = false,
  historico: Array<{ titulo: string; publicadoEm: string }> = [],
  agora: Date = new Date(),
): PautaDoPlano {
  const v = veiculosLexicos(c.title, doDia);
  const desde = assuntoDesde(c.title, historico, agora);
  const interesse = interesseDoPublico(c.title, c.summary ?? "");
  return {
    storyId: c.storyId,
    titulo: c.title,
    fonte: c.sourceDomain,
    publicadoEm,
    eixo: c.classificacao?.eixo ?? null,
    pais: c.classificacao?.pais ?? null,
    relevancia: c.classificacao?.relevancia ?? null,
    veiculos: v,
    ...(v >= VEICULOS_DA_PAUTA_QUENTE ? { quente: true } : {}),
    resumo: (c.summary ?? "").slice(0, 400),
    ...(prioritaria ? { prioritaria } : {}),
    ...(interesse.brasil ? { brasil: true } : {}),
    ...(interesse.soBrasil ? { soBrasil: true } : {}),
    ...(interesse.famoso ? { famoso: true } : {}),
    ...(desde ? { assuntoDesde: desde } : {}),
  };
}

export function volumesDoProjeto(projeto: Pick<Project, "settings" | "timezone">): MaterialDoPlano["volumes"] {
  const c = cadenciaDoProjeto(projeto);
  return { newsletter: c.newsletter.volume, artigos: c.portal.volume.maximo, instagram: c.instagram.volume.maximo };
}

/** Pura: as regras que não dependem de gosto. Devolve os motivos de recusa, vazio quando passa. */
export function conferirPlano(itens: ItensDoPlano, material: MaterialDoPlano): string[] {
  const motivos: string[] = [];
  const pool = new Set(material.pautas.map((p) => p.storyId));
  const reels = new Set(material.reels.map((r) => r.id));
  const v = material.volumes;

  if (itens.newsletter.length && (itens.newsletter.length < v.newsletter.minimo || itens.newsletter.length > v.newsletter.maximo)) {
    motivos.push(`a newsletter leva de ${v.newsletter.minimo} a ${v.newsletter.maximo} pautas, o plano tem ${itens.newsletter.length}`);
  }
  if (itens.artigos.length > v.artigos) motivos.push(`o portal leva até ${v.artigos} matérias, o plano tem ${itens.artigos.length}`);
  if (itens.posts.length + itens.reels.length > v.instagram) {
    motivos.push(`o Instagram leva até ${v.instagram} peças por dia (posts e Reels juntos), o plano tem ${itens.posts.length + itens.reels.length}`);
  }

  const canais: Array<[keyof Pick<ItensDoPlano, "newsletter" | "artigos" | "posts">, string[]]> = [
    ["newsletter", material.jaUsadas.newsletter],
    ["artigos", material.jaUsadas.artigos],
    ["posts", material.jaUsadas.instagram],
  ];
  for (const [canal, usadas] of canais) {
    const lista = itens[canal];
    if (new Set(lista).size !== lista.length) motivos.push(`${canal}: a mesma pauta duas vezes`);
    // A mesma notícia por duas fontes tem storyIds diferentes e o mesmo título (29/10/2026).
    const titulos = new Map<string, string>();
    for (const id of lista) {
      const t = (material.pautas.find((p) => p.storyId === id)?.titulo ?? "").toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").trim();
      if (!t) continue;
      if (titulos.has(t)) motivos.push(`${canal}: ${id} repete a pauta ${titulos.get(t)} (mesmo título); escolha outra`);
      else titulos.set(t, id);
    }
    for (const id of lista) {
      if (!pool.has(id)) motivos.push(`${canal}: ${id} não está entre as pautas aprovadas na triagem`);
      else if (usadas.includes(id)) motivos.push(`${canal}: ${id} já saiu neste canal nos últimos 30 dias`);
    }
  }
  for (const id of itens.reels) if (!reels.has(id)) motivos.push(`reels: ${id} não está entre os vídeos sugeridos`);
  // Vídeo primeiro (09/11/2026): havendo vídeo sugerido, o dia leva Reel de vídeo.
  const minimoDeVideos = minimoDeReelsDeVideo(material.reels.length, v.instagram);
  // 10/11/2026: obrigar o vídeo fez o plano levar vídeo de 28/10 "porque a plataforma exige".
  // Menos vídeo vale quando o plano diz em `porque.reels` por que os sugeridos não servem.
  if (itens.reels.length < minimoDeVideos && (itens.porque?.reels ?? "").trim().length < 15) {
    motivos.push(
      `reels: há ${material.reels.length} vídeo(s) sugerido(s); o dia leva pelo menos ${minimoDeVideos} Reel(s) de vídeo, o plano tem ${itens.reels.length}. Se nenhum serve (velho, repetido, sem notícia), diga por quê em porque.reels`,
    );
  }

  const formatos = itens.formatos ?? {};
  for (const id of Object.keys(formatos)) if (!itens.posts.includes(id)) motivos.push(`formatos: ${id} não está em posts`);
  motivos.push(...motivosDeFormato(itens.posts, formatos));
  // O vídeo que o plano recusou com motivo (velho, repetido) não conta para o mínimo do dia.
  const videosRecusados = (itens.porque?.reels ?? "").trim().length >= 15;
  const minimoDoDia = minimoDoInstagram(material, videosRecusados ? itens.reels.length : material.reels.length);
  const noInstagram = itens.posts.length + itens.reels.length;
  if (noInstagram < minimoDoDia && (itens.porque?.instagram ?? "").trim().length < 15) {
    motivos.push(
      `o Instagram leva ${minimoDoDia} peças hoje (posts e Reels juntos), o plano tem ${noInstagram}. Complete com pauta quente; se não há pauta que sirva, diga por quê em porque.instagram`,
    );
  }

  const comFoto = new Set([...itens.newsletter, ...itens.artigos, ...itens.posts]);
  for (const id of comFoto) if (!itens.cenas[id]?.consulta) motivos.push(`cenas: falta a busca da foto de contexto de ${id}`);
  for (const id of [...comFoto, ...itens.reels]) if (!itens.porque[id]) motivos.push(`porque: falta a frase de ${id}`);

  if (comFoto.size === 0 && itens.reels.length === 0) motivos.push("o plano está vazio");
  return motivos;
}

const SYSTEM = [
  "Você é o editor-chefe do eua.journal: notícias dos Estados Unidos para brasileiros que sonham em morar, trabalhar ou investir lá.",
  "Monte o plano de produção do dia a partir das pautas que a triagem aprovou e dos vídeos sugeridos para Reel.",
  "O PERFIL É UM JORNAL DOS EUA. Notícia só do Brasil, sem os Estados Unidos no fato (STF, briga política interna, Congresso, polícia), não entra em canal nenhum, nem com gente conhecida no centro. A marca SÓ BRASIL quer dizer que o título não cita os EUA: confira no resumo. Se o fato acontece nos EUA ou envolve os EUA (Flávio nos EUA, americano no Brasil, Washington reagindo), ele serve; se não, fica de fora.",
  "Critérios, nesta ordem: 1) BRASIL E EUA, o fato que liga o Brasil aos Estados Unidos (brasileiro nos EUA, Trump ou o governo americano falando do Brasil, Lula e Washington, dólar e mercado brasileiro reagindo aos EUA), marcado BRASIL E EUA; 2) GENTE CONHECIDA do público brasileiro no centro (Trump, Musk, Bezos, Zuckerberg, Lula, Bolsonaro), marcado GENTE CONHECIDA; 3) o que está QUENTE (mais veículos contando o mesmo fato; as marcadas QUENTE têm 3 ou mais); 4) utilidade que dá vontade de mandar para alguém (o teste de alerta na TV, a taxa das compras até US$ 50). Variedade de editorias, nada de imigração.",
  "O QUE O PERFIL NÃO QUER (auditoria de 02/12/2026): notícia de empresa americana sem rosto e sem ligação com o Brasil (balanço de varejista, índice de bolsa batendo recorde, investimento de outro país nos EUA, bilheteria) e vídeo de curiosidade sem notícia (bicho, óvni, desfile) ficaram entre 100 e 300 views, contra mais de 2 mil do Brasil nos EUA. Só entram para completar o dia, nunca na frente de uma pauta marcada BRASIL E EUA ou GENTE CONHECIDA.",
  REGRA_DA_RELEVANCIA,
  REGRA_DO_ASSUNTO_ANTIGO,
  "Prefira NARRATIVAS: a história que está andando e rende capítulo (personagem conhecido, conflito, virada, número que surpreende, decisão com consequência), e não o comunicado frio ou a matéria de serviço. Pauta fria só completa o dia.",
  "Newsletter: as pautas mais fortes do dia, a mais forte primeiro. Matérias do portal: pautas com material para um texto completo e que alguém procuraria no Google. Posts: as mais quentes e visuais, com gente ou marca conhecida no centro. Reels sugeridos (vídeos de terceiros): só vídeo que conte uma notícia, sem humor.",
  "O INSTAGRAM É CARROSSEL E VÍDEO DE VERDADE, como o Not Journal (74% carrossel, o resto vídeo, nenhum Reel de foto com música). O dia leva todas as peças da cadência: os posts de notícia em `posts` e os Reels de vídeo em `reels`.",
  "Formato de cada post, em `formatos`: SEMPRE \"carrossel\", a notícia em slides (capa com o protagonista em close, de 1 a 4 passos com foto cada e o fechamento \"Siga @eua.journal\"). A pauta de pouco material vira o carrossel curto (capa, um passo e o fechamento). \"reel\" e \"estatico\" são recusados em `posts`: o Reel é só o vídeo de verdade, em `reels`.",
  "SÓ O QUE ESTÁ QUENTE AGORA, de hoje ou de ontem: notícia que requenta fato de dias atrás (mesmo publicada hoje por outro veículo) não entra, vídeo publicado antes de ontem não entra, e nada que já saiu no perfil volta, nem como pauta nem como vídeo. Desdobramento só com fato NOVO de hoje. Sem vídeo novo que sirva, deixe `reels` vazio: não complete com vídeo velho.",
  "VÍDEO DA PAUTA (04/12/2026): o vídeo marcado VÍDEO DA PAUTA é o vídeo cru de um canal da lista (Reuters, AP, AFP, Bloomberg, a Casa Branca, o C-SPAN) sobre uma pauta da lista; prefira-o a qualquer outro. O Instagram fica perto de três carrosséis para um vídeo: dos posts do dia, 1 a 3 são Reels de vídeo. O marcado REEL EDITADO POR VEÍCULO chega com o logotipo e a legenda do veículo gravados: só entra quando não houver vídeo de canal que sirva.",
  "VÍDEO PRIMEIRO: os Reels de vídeo (a fala da pessoa, legendada em português) são o formato que mais rende. Havendo vídeo sugerido que conte notícia, ponha em `reels` até 3 por dia, os mais quentes primeiro (CEO, presidente, autoridade falando do assunto do dia). Se nenhum sugerido serve (velho, já saiu no perfil, não conta notícia), leve menos ou nenhum e diga por quê em `porque.reels`.",
  "A HISTÓRIA MAIS QUENTE DO DIA pode sair em dois formatos no Instagram: o carrossel dela em `posts` e um Reel de vídeo sobre ela em `reels` (a fala de quem está no centro da história). É variação, não repetição: cada peça conta um lado.",
  "A mesma pauta pode sair em mais de um canal. O Instagram tem um teto só para posts e Reels juntos.",
  "Para cada pauta, dê em `cenas` a busca em inglês de uma foto de contexto (o lugar, o objeto ou o ambiente do assunto, sem pessoa identificável e sem texto), e em `porque` uma frase dizendo por que ela entra.",
].join("\n");

/** Pura: a linha de um vídeo sugerido, com a data de publicação, para o Claude ver a idade. */
export function linhaDoReel(r: MaterialDoPlano["reels"][number]): string {
  const quando = r.publicado ? ` | publicado ${r.publicado.slice(0, 16).replace("T", " ")} UTC` : "";
  const marca = r.pauta ? ` | VÍDEO DA PAUTA ${r.pauta}` : r.fonte === "instagram" ? " | REEL EDITADO POR VEÍCULO (logo e legenda dele gravados)" : "";
  return `- ${r.id} | ${r.fonte} @${r.autor ?? "?"} | nota ${r.nota}${quando}${marca} | ${r.titulo ?? ""} | ${r.link ?? ""}`;
}

/** Pura: o bloco do que já saiu no perfil (10/11/2026: o plano repetia fato publicado). */
export function blocoDoPerfil(noPerfil: string[] | undefined): string {
  if (!noPerfil?.length) return "";
  return `JÁ SAIU NO PERFIL NOS ÚLTIMOS DIAS (nenhuma pauta nem vídeo pode repetir estes FATOS, nem com outra manchete ou outro ângulo; só entra desdobramento com fato NOVO de hoje):\n${noPerfil.map((t) => `- ${t}`).join("\n")}`;
}

function userDoPlano(m: MaterialDoPlano): string {
  const pautas = m.pautas
    .map((p) => `- ${p.storyId} | ${p.titulo} | ${p.fonte ?? "?"} | ${p.eixo ?? "?"}/${p.pais ?? "?"} | relevância ${p.relevancia ?? "?"} | ${p.veiculos} veículo(s)${marcasDaPauta(p)}\n  ${p.resumo}`)
    .join("\n");
  const reels = m.reels.map(linhaDoReel).join("\n");
  return [
    `DATA: ${m.data}`,
    blocoDoPerfil(m.noPerfil),
    `VOLUMES: newsletter ${m.volumes.newsletter.minimo} a ${m.volumes.newsletter.maximo}; portal até ${m.volumes.artigos}; Instagram até ${m.volumes.instagram} (posts e Reels juntos).`,
    `PAUTAS APROVADAS NA TRIAGEM (${m.pautas.length}):\n${pautas || "(nenhuma)"}`,
    m.pautas.some((p) => p.prioritaria)
      ? "FONTE PRIORITÁRIA: o dono quer essas fontes na frente. Entre pautas de valor parecido, escolha a da fonte prioritária, e dê a ela pelo menos um canal quando a pauta se sustentar."
      : "",
    `VÍDEOS SUGERIDOS PARA REEL (${m.reels.length}):\n${reels || "(nenhum)"}`,
    m.reprovacao ? `O DONO REPROVOU O PLANO ANTERIOR. Corrija isto: ${m.reprovacao}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function abrirPlano(projeto: Project, plano: PlanoDoDia, material: MaterialDoPlano, tarefas: TarefasStore): Promise<Tarefa> {
  return tarefas.abrir({
    projectId: projeto.id,
    editionDate: plano.data,
    tipo: TIPO_DO_PLANO,
    chave: `plano-${plano.data}`,
    instrucao: { system: SYSTEM, user: userDoPlano(material), orientacao: "Responda SÓ com o JSON do esquema.", reparos: 0 },
    material: { ...material, planoId: plano.id } as unknown as Record<string, unknown>,
    esquema: ESQUEMA,
  });
}

/** Pura: o plano novo com os extras do anterior (formato, cena e frase de cada um). */
export function comExtrasDe(novo: ItensDoPlano, anterior: ItensDoPlano | undefined): ItensDoPlano {
  const extras = (anterior?.extras ?? []).filter((id) => !novo.posts.includes(id));
  if (!extras.length) return novo;
  const de = <T>(mapa: Record<string, T> | undefined) => Object.fromEntries(extras.filter((id) => mapa?.[id] !== undefined).map((id) => [id, mapa![id]]));
  return {
    ...novo,
    extras,
    formatos: { ...de(anterior?.formatos), ...(novo.formatos ?? {}) },
    cenas: { ...de(anterior?.cenas), ...novo.cenas },
    porque: { ...de(anterior?.porque), ...novo.porque },
  };
}

export type DepsDoPlano = {
  tarefas: TarefasStore;
  planos: PlanosStore;
  /** Põe o plano na fila de aprovação (ramo `plano`). */
  enfileirar: (plano: PlanoDoDia) => Promise<void>;
};

export async function entregarPlano(
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  deps: DepsDoPlano,
): Promise<{ ok: true; desfecho: "plano_na_fila"; planoId: string } | { ok: true; desfecho: "reparar"; tarefa: Tarefa; motivos: string[] }> {
  const material = tarefa.material as unknown as MaterialDoPlano & { planoId: string };
  const lido = ItensDoPlanoSchema.safeParse(resultado);
  const motivos = lido.success ? conferirPlano(lido.data, material) : [`a resposta não cabe no esquema do plano: ${lido.error.issues[0]?.message ?? ""}`];
  if (!lido.success || motivos.length) {
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  await deps.tarefas.entregar(tarefa.id, resultado, quem);
  // O link que o dono mandou antes do plano (10/11/2026) continua no dia: o plano proposto não o apaga.
  const anterior = await deps.planos.porId(material.planoId);
  const plano = await deps.planos.atualizar(material.planoId, {
    itens: comExtrasDe(lido.data, anterior?.itens),
    estado: "aguardando",
    etapa: "aguardando_aprovacao",
    motivo: null,
    tarefaId: tarefa.id,
  });
  await deps.enfileirar(plano);
  return { ok: true, desfecho: "plano_na_fila", planoId: plano.id };
}

/**
 * A reprovação do plano no painel: a mesma tarefa volta ao Claude com o motivo.
 * `renovar` relê os vídeos sugeridos e o feed (10/11/2026): sem isso o plano
 * refeito voltava com os mesmos vídeos de 28/10 que motivaram a reprovação.
 */
export async function reabrirPlano(
  plano: PlanoDoDia,
  motivo: string,
  deps: Pick<DepsDoPlano, "tarefas" | "planos"> & { renovar?: () => Promise<Pick<MaterialDoPlano, "reels" | "noPerfil">> },
): Promise<Tarefa | null> {
  const tarefa = plano.tarefaId ? await deps.tarefas.porId(plano.tarefaId) : null;
  if (!tarefa) return null;
  const novos = deps.renovar ? await deps.renovar() : {};
  const material = { ...(tarefa.material as unknown as MaterialDoPlano), ...novos, reprovacao: motivo };
  await deps.planos.atualizar(plano.id, { estado: "reprovado", etapa: "plano", motivo });
  return deps.tarefas.pedirReparo(
    tarefa.id,
    tarefa.resultado,
    [`[PAINEL] ${motivo}`],
    "painel",
    { system: SYSTEM, user: userDoPlano(material), orientacao: "Responda SÓ com o JSON do esquema." },
    deps.renovar ? (material as unknown as Record<string, unknown>) : undefined,
  );
}

export function reelsDoPlano(lista: CandidatoDeReel[]): MaterialDoPlano["reels"] {
  /*
   * O vídeo cru de canal vem antes do Reel pronto de perfil de jornal
   * (04/12/2026): o do Instagram chega com o logotipo e a legenda do veículo
   * gravados, e a nossa legenda entra por cima. A ordem é estável dentro de
   * cada grupo, a da nota.
   */
  const peso = (r: CandidatoDeReel) => (r.fonte === "instagram" ? 1 : 0);
  return [...lista]
    .sort((a, b) => peso(a) - peso(b))
    .map((r) => {
      const pauta = typeof r.metricas?.pauta === "string" ? r.metricas.pauta : undefined;
      return {
        id: r.id, fonte: r.fonte, autor: r.autor, titulo: r.titulo, nota: r.nota, link: r.permalink, publicado: r.publicadoEm,
        ...(pauta ? { pauta } : {}),
      };
    });
}
