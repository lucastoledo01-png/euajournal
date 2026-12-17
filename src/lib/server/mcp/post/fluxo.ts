import { semVeiculoNoTitulo } from "@/lib/server/newsroom/anti-vicios";
import { z } from "zod";
import type { Project } from "@/lib/server/projects";
import { blocoDoAngulo, type Angulo } from "../dia/angulo";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import { aceitarClaims, montarSystemDeClaims, montarUserDeClaims } from "@/lib/server/editorial/claims-semanticas";
import { RespostaDeClaimsSchema } from "@/lib/server/editorial/claims-semanticas";
import { pautaAvaliadaDoContexto } from "@/lib/server/aprovacao/contexto-de-producao";
import {
  aceitarCopy,
  CopyDoPostSchema,
  instrucaoDeReparoDaCopy,
  montarLegenda,
  montarSystemDaCopy,
  montarUserDaCopy,
  levaCta,
  type CopyDoPost,
  type MarcaSocial,
} from "@/lib/server/social/copy";
import { auditarCarrossel, auditarEstatico } from "@/lib/server/social/carrossel/semantica";
import {
  aceitarCopyDoCarrossel,
  CopyDoCarrosselSchema,
  instrucaoDeReparoDoCarrossel,
  montarSystemDoCarrossel,
  montarUserDoCarrossel,
  type CopyDoCarrossel,
} from "@/lib/server/social/carrossel/copy";
import { MINIMO_DE_SLIDES, papeisDoModelo, papeisPara, type EstruturaDoCarrossel, type PapelDeSlide } from "@/lib/server/social/carrossel/estrutura";
import { determinarFormatoDaNoticia } from "@/lib/server/social/carrossel/formato";
import {
  conferirDestaque,
  conferirFormaDosSlides,
  conferirLinguagemDoCarrossel,
  problemasDeAncoragem,
  slidesSemLastro,
} from "@/lib/server/social/carrossel/guarda";
import { maximoDeReparos } from "@/lib/server/social/gerador";
import { avaliarPostSocial, type ContextoDoPost, type VeredictoDoPost } from "@/lib/server/social/social-guard";
import type { MaterialDoPost } from "./material";
import {
  BLOCO_DAS_VARIACOES,
  AvaliacaoDaMancheteSchema,
  candidatasParaAvaliar,
  destaqueParaAManchete,
  ESQUEMA_DA_AVALIACAO,
  instrucaoDaAvaliacao,
  lerVariacoes,
  ordemDasCandidatas,
  totalDaNota,
  TIPO_DA_AVALIACAO,
  VariacoesSchema,
  type CalibracaoDoPerfil,
  type CandidataDaManchete,
  type Variacao,
} from "./manchete";
import type { Tarefa, TarefasStore } from "../tarefas-store";

/**
 * O post do Claude, da pauta à peça pronta para montar (27/10/2026).
 *
 * É o laço de `gerarPostDaPauta` (`social/gerador.ts`) com o modelo do lado de
 * fora: em vez de chamar a OpenAI e esperar, a plataforma abre uma tarefa e
 * volta quando o Claude entrega. A ordem é a mesma da esteira:
 *
 *   escrever_post ─► auditar_post ─► guarda ─┬─ passou: pronto para montar
 *         ▲                                  ├─ reparar: volta para escrever
 *         └──────────── até 2 reparos ───────┴─ descartar: tarefa cancelada
 *
 * O texto que o Claude recebe é o MESMO que a OpenAI receberia
 * (`montarSystemDaCopy`, `montarUserDaCopy`, o reparo de `instrucaoDeReparoDaCopy`),
 * montado dentro das instruções vigentes do projeto e com a voz e a memória
 * do canal do post. A entrega passa pela MESMA limpeza (`aceitarCopy`), pela
 * MESMA auditoria (`auditarEstatico`, com o Claude no lugar do auditor) e pela
 * MESMA guarda (`avaliarPostSocial`).
 *
 * A auditoria é uma tarefa separada, com material isolado: só o pacote e o
 * texto, nada do raciocínio da escrita. O MCP não enxerga a conversa, então
 * não consegue OBRIGAR outro contexto; a ferramenta recomenda auditar numa
 * conversa nova, e quem entregou fica gravado.
 */

/** O que a tarefa de escrita guarda além do material: a marca, para a entrega ler a mesma keyword. */
export type MaterialDaEscrita = MaterialDoPost & {
  keyword: string;
  hashtags: boolean;
  /** O carrossel de notícia (09/11/2026): a estrutura e os papéis que a escrita seguiu. */
  carrossel?: { estrutura: EstruturaDoCarrossel; papeis: PapelDeSlide[] };
};

/** Índice da legenda na auditoria do carrossel: os slides usam de 0 em diante. */
const INDICE_DA_LEGENDA = 100;

/**
 * Pura: a estrutura do carrossel de notícia que o pacote sustenta. Pacote que
 * a esteira faria peça única ainda vira o carrossel curto (capa, um passo e o
 * convite), porque quem pediu carrossel foi o plano aprovado.
 */
export function estruturaDoCarrosselDoClaude(
  pacote: MaterialDoPost["pacote"],
  posicao: number,
  keyword: string,
): { estrutura: EstruturaDoCarrossel; papeis: PapelDeSlide[] } {
  const decisao = determinarFormatoDaNoticia(pacote);
  const estrutura: EstruturaDoCarrossel = decisao.formato === "carousel" && decisao.estrutura ? decisao.estrutura : "noticia_curta";
  const slides = decisao.formato === "carousel" ? decisao.slides : MINIMO_DE_SLIDES;
  const comCta = levaCta(posicao) && Boolean(keyword.trim());
  return { estrutura, papeis: papeisPara(estrutura, Math.max(slides, MINIMO_DE_SLIDES), comCta) };
}

export type ResultadoDaEscrita = {
  copy: CopyDoPost;
  /**
   * Quantas reescritas a guarda já pediu. Contado à parte, e não por
   * `tentativas`, que conta toda entrega, inclusive a que nem coube no esquema.
   */
  reparos: number;
  /** Preenchido quando a auditoria e a guarda passaram. Só aí o post pode ser montado. */
  pronto?: { auditoria: string; em: string };
  /** As seis variações da manchete que a escrita entregou (08/12/2026). */
  variacoes?: Variacao[];
  /** O que o avaliador decidiu: a manchete original, a escolhida e as notas. */
  manchete?: { original: string; escolhida: string; nota: number | null; motivo: string };
};

export type DepsDoPost = {
  tarefas: TarefasStore;
  marca: (projeto: Project) => Promise<MarcaSocial>;
  comInstrucoes: <T>(projeto: Project, fn: () => Promise<T>) => Promise<T>;
  candidata: (projectIdDaFonte: string, storyId: string) => Promise<CandidataPersistida | null>;
  material: (projeto: Project, storyId: string, data: string, opcoes?: { semFoto?: boolean }) => Promise<{ ok: true; material: MaterialDoPost } | { ok: false; motivo: string }>;
  env?: Record<string, string | undefined>;
  agora?: () => Date;
  /**
   * O que o avaliador de manchete lê além das candidatas (08/12/2026): a
   * calibração do perfil e as manchetes recentes do feed. Ausente, não há
   * avaliação: o post fica pronto com a manchete que a auditoria aprovou.
   */
  contextoDaManchete?: (projectId: string, data: string) => Promise<{ calibracao: CalibracaoDoPerfil | null; recentes: string[] }>;
};

// O esquema que o Claude recebe pede também as variações da manchete; a esteira da OpenAI não muda.
export const ESQUEMA_DA_COPY = z.toJSONSchema(CopyDoPostSchema.extend({ variacoes_de_manchete: VariacoesSchema }), { io: "input" }) as Record<string, unknown>;
export const ESQUEMA_DO_CARROSSEL = z.toJSONSchema(CopyDoCarrosselSchema.extend({ variacoes_de_manchete: VariacoesSchema }), {
  io: "input",
}) as Record<string, unknown>;
export const ESQUEMA_DA_AUDITORIA = z.toJSONSchema(RespostaDeClaimsSchema, { io: "input" }) as Record<string, unknown>;

export const ORIENTACAO_DA_ESCRITA =
  "Responda SÓ com o JSON do esquema, seguindo a instrução (system e user) ao pé da letra. " +
  "Você escreve; a plataforma confere com as mesmas guardas da esteira e devolve o que corrigir.";

export const ORIENTACAO_DA_AUDITORIA =
  "Audite como se não tivesse escrito este texto: de preferência numa conversa nova. " +
  "Julgue só pelo pacote factual que vem aqui, e responda SÓ com o JSON do esquema.";

type Desfecho =
  | { desfecho: "reparar"; tarefa: Tarefa; motivos: string[] }
  | { desfecho: "auditar"; tarefa: Tarefa }
  | { desfecho: "avaliar_manchete"; tarefa: Tarefa }
  | { desfecho: "pronto"; storyId: string }
  | { desfecho: "descartado"; storyId: string; motivos: string[] };

export type ResultadoDaEntrega = { ok: true } & Desfecho;

function erro(mensagem: string) {
  return { ok: false as const, error: mensagem };
}

/** Abre a escrita de um post. Pauta que já tem escrita no dia devolve a tarefa que existe. */
export async function iniciarPost(
  projeto: Project,
  pedido: { storyId: string; data: string; carrossel?: boolean; angulo?: Angulo; antiexemplos?: string; semFoto?: boolean },
  deps: DepsDoPost,
): Promise<{ ok: true; tarefa: Tarefa } | { ok: false; error: string }> {
  const m = await deps.material(projeto, pedido.storyId, pedido.data, pedido.semFoto ? { semFoto: true } : undefined);
  if (!m.ok) return erro(m.motivo);

  const candidata = await deps.candidata(m.material.origem.projectId, pedido.storyId);
  const marca = await deps.marca(projeto);
  const pauta = pautaAvaliadaDoContexto(m.material.pauta, candidata);
  const carrossel = pedido.carrossel ? estruturaDoCarrosselDoClaude(m.material.pacote, m.material.posicao, marca.keyword) : undefined;

  const instrucao = await deps.comInstrucoes(projeto, async () =>
    carrossel
      ? {
          system: montarSystemDoCarrossel(marca, carrossel.estrutura, carrossel.papeis),
          user: montarUserDoCarrossel(pauta, m.material.pacote),
          orientacao: ORIENTACAO_DA_ESCRITA,
        }
      : {
          system: montarSystemDaCopy(marca),
          user: montarUserDaCopy(pauta, m.material.pacote),
          orientacao: ORIENTACAO_DA_ESCRITA,
        },
  );

  if (deps.contextoDaManchete) instrucao.user = `${instrucao.user}\n\n${BLOCO_DAS_VARIACOES}`;
  // O briefing do editor-chefe (11/12/2026): por que o brasileiro se interessa e o contexto que falta.
  const briefing = blocoDoAngulo(pedido.angulo);
  if (briefing) instrucao.user = `${instrucao.user}\n\n${briefing}`;
  if (pedido.antiexemplos) instrucao.user = `${instrucao.user}\n\n${pedido.antiexemplos}`;

  const material: MaterialDaEscrita = {
    ...m.material,
    keyword: marca.keyword,
    hashtags: marca.hashtags === true,
    ...(carrossel ? { carrossel } : {}),
  };
  const tarefa = await deps.tarefas.abrir({
    projectId: projeto.id,
    editionDate: pedido.data,
    tipo: "escrever_post",
    chave: pedido.storyId,
    instrucao,
    material,
    esquema: carrossel ? ESQUEMA_DO_CARROSSEL : ESQUEMA_DA_COPY,
  });
  return { ok: true, tarefa };
}

async function contextoDaGuarda(material: MaterialDaEscrita, deps: DepsDoPost): Promise<ContextoDoPost> {
  const candidata = await deps.candidata(material.origem.projectId, material.pauta.storyId);
  return {
    pauta: pautaAvaliadaDoContexto(material.pauta, candidata),
    pacote: material.pacote,
    candidata,
    keyword: material.keyword,
    fechamentoDaNewsletter: (deps.env ?? process.env).NEWSLETTER_FINAL_LINE,
    hashtags: material.hashtags,
  };
}

function motivosDo(veredicto: VeredictoDoPost): string[] {
  return veredicto.issues.map((p) => `[${p.motivo}] ${p.detalhe}`);
}

/**
 * O que a auditoria lê. No carrossel, cada slide é um item com o índice dele
 * (o mesmo que `auditarCarrossel` usa), e a legenda vai com o índice 100.
 */
function itensDaAuditoria(copy: CopyDoPost, material: MaterialDaEscrita) {
  const legenda = { indice: material.carrossel ? INDICE_DA_LEGENDA : 0, titulo: copy.headline, texto: montarLegenda(copy), pacote: material.pacote };
  if (!material.carrossel) return [legenda];
  const papeis = material.carrossel.papeis;
  const doModelo = papeisDoModelo(papeis);
  const slides = ((copy as CopyDoCarrossel).slides ?? []).flatMap((s, i) => {
    const papel = doModelo[i];
    const texto = [s.titulo, s.corpo, ...(s.bullets ?? []), s.lado_a, s.lado_b].filter(Boolean).join("\n");
    if (!papel || !s.corpo.trim()) return [];
    return [{ indice: i, titulo: `slide ${papeis.indexOf(papel) + 1} (${papel.papel})`, texto, pacote: material.pacote }];
  });
  return [...slides, legenda];
}

/** Os problemas do carrossel: os deterministas da esteira e a auditoria por slide e da legenda. */
async function problemasDoCarrossel(copy: CopyDoCarrossel, material: MaterialDaEscrita, aceita: ClaimsAceitas) {
  const papeis = material.carrossel!.papeis;
  const pacote = material.pacote;
  const deterministas = [
    ...problemasDeAncoragem(slidesSemLastro(copy.slides, papeis, pacote)),
    ...conferirFormaDosSlides(copy.slides, papeis),
    ...conferirLinguagemDoCarrossel(copy.headline, copy.slides, montarLegenda(copy)),
    ...conferirDestaque(copy.destaque, copy.headline),
  ];
  const dosSlides = { ...aceita, claims: aceita.claims.filter((c) => c.pauta !== INDICE_DA_LEGENDA) };
  const daLegenda = { ...aceita, claims: aceita.claims.filter((c) => c.pauta === INDICE_DA_LEGENDA).map((c) => ({ ...c, pauta: 0 })) };
  const [slides, legenda] = await Promise.all([
    auditarCarrossel(
      { headline: copy.headline, pacote, slides: copy.slides, papeis },
      { auditor: async () => ({ ...dosSlides, custoUsd: 0, tokens: 0, erro: null }) },
    ),
    auditarEstatico(
      { titulo: copy.headline, texto: montarLegenda(copy), pacote },
      { auditor: async () => ({ ...daLegenda, custoUsd: 0, tokens: 0, erro: null }) },
    ),
  ]);
  return [...deterministas, ...slides.problemas, ...legenda.problemas];
}

type ClaimsAceitas = Exclude<ReturnType<typeof aceitarClaims>, { erro: string }>;

async function entregarEscrita(tarefa: Tarefa, resultado: unknown, quem: string, deps: DepsDoPost): Promise<ResultadoDaEntrega> {
  const material = tarefa.material as MaterialDaEscrita;
  let copy: CopyDoPost;
  try {
    copy = material.carrossel
      ? aceitarCopyDoCarrossel(resultado, material.carrossel.papeis, material.posicao, material.keyword)
      : aceitarCopy(resultado, material.posicao, material.keyword);
  } catch (e) {
    const motivos = [`a resposta não cabe no esquema da copy: ${e instanceof Error ? e.message : String(e)}`];
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }

  // O veículo sai do fim da manchete (15/12/2026): a fonte fica na legenda.
  copy = { ...copy, headline: semVeiculoNoTitulo(copy.headline) };
  const reparos = (tarefa.resultado as Partial<ResultadoDaEscrita> | null)?.reparos ?? 0;
  const variacoes = lerVariacoes(resultado, copy.headline);
  const entregue = await deps.tarefas.entregar(
    tarefa.id,
    { copy, reparos, ...(variacoes.length ? { variacoes } : {}) } satisfies ResultadoDaEscrita,
    quem,
  );
  const auditoria = await deps.tarefas.abrir({
    projectId: tarefa.projectId,
    editionDate: tarefa.editionDate,
    tipo: "auditar_post",
    // Uma auditoria por versão da copy: o reparo abre outra.
    chave: `${tarefa.chave}#${entregue.tentativas}`,
    instrucao: {
      system: montarSystemDeClaims({ comEscopo: true }),
      user: montarUserDeClaims(itensDaAuditoria(copy, material), { pacoteUmaVez: true }),
      orientacao: ORIENTACAO_DA_AUDITORIA,
    },
    material: { escrita: tarefa.id, storyId: tarefa.chave },
    esquema: ESQUEMA_DA_AUDITORIA,
  });
  return { ok: true, desfecho: "auditar", tarefa: auditoria };
}

async function entregarAuditoria(tarefa: Tarefa, resultado: unknown, quem: string, deps: DepsDoPost): Promise<ResultadoDaEntrega> {
  const aceita = aceitarClaims(resultado);
  if ("erro" in aceita) {
    const motivos = [`a resposta não cabe no esquema da auditoria: ${aceita.erro}`];
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  await deps.tarefas.entregar(tarefa.id, resultado, quem);
  if ((tarefa.material as { mancheteNova?: unknown }).mancheteNova) return entregarAuditoriaDaManchete(tarefa, aceita, deps);

  const escritaId = String((tarefa.material as { escrita?: unknown }).escrita ?? "");
  const escrita = await deps.tarefas.porId(escritaId);
  if (!escrita) throw new Error(`a escrita ${escritaId} desta auditoria não existe`);
  const material = escrita.material as MaterialDaEscrita;
  const { copy, reparos: reparosGastos, variacoes = [] } = escrita.resultado as ResultadoDaEscrita;

  // A auditoria da esteira, com o veredito do Claude no lugar da chamada à OpenAI.
  const problemasDoFormato = material.carrossel
    ? await problemasDoCarrossel(copy as CopyDoCarrossel, material, aceita)
    : (
        await auditarEstatico(
          { titulo: copy.headline, texto: montarLegenda(copy), pacote: material.pacote },
          { auditor: async () => ({ ...aceita, custoUsd: 0, tokens: 0, erro: null }) },
        )
      ).problemas;

  const contexto = await contextoDaGuarda(material, deps);
  const veredicto = avaliarPostSocial(copy, { ...contexto, problemasDoFormato }, reparosGastos);

  if (veredicto.passed) {
    // A avaliação da manchete (08/12/2026) vem antes de o post ficar pronto.
    if (variacoes.length && deps.contextoDaManchete) {
      const avaliacao = await abrirAvaliacao(escrita, tarefa.id, copy, variacoes, material, deps);
      if (avaliacao) return { ok: true, desfecho: "avaliar_manchete", tarefa: avaliacao };
    }
    const em = (deps.agora ? deps.agora() : new Date()).toISOString();
    await deps.tarefas.anotar(escrita.id, {
      copy,
      reparos: reparosGastos,
      ...(variacoes.length ? { variacoes } : {}),
      pronto: { auditoria: tarefa.id, em },
    } satisfies ResultadoDaEscrita);
    return { ok: true, desfecho: "pronto", storyId: escrita.chave };
  }

  const motivos = motivosDo(veredicto);
  const teto = maximoDeReparos(deps.env ?? process.env);
  if (veredicto.finalDecision === "reparar" && reparosGastos < teto) {
    const original = escrita.instrucao as { system?: string; user?: string; orientacao?: string };
    // A mesma montagem do reparo da esteira: o pedido original, com o que corrigir no fim.
    const userOriginal = String(original.user ?? "").split(/\n\n\nO (?:texto|carrossel) abaixo foi recusado\./)[0];
    const instrucao = {
      ...original,
      user: `${userOriginal}\n\n${
        material.carrossel
          ? instrucaoDeReparoDoCarrossel(copy as CopyDoCarrossel, veredicto.repairableIssues)
          : instrucaoDeReparoDaCopy(copy, veredicto.repairableIssues)
      }`,
    };
    return {
      ok: true,
      desfecho: "reparar",
      motivos,
      tarefa: await deps.tarefas.pedirReparo(
        escrita.id,
        { copy, reparos: reparosGastos + 1 } satisfies ResultadoDaEscrita,
        motivos,
        quem,
        instrucao,
      ),
    };
  }

  await deps.tarefas.cancelar(escrita.id, motivos);
  return { ok: true, desfecho: "descartado", storyId: escrita.chave, motivos };
}

type MaterialDaAvaliacao = { escrita: string; auditoria: string; storyId: string; candidatas: CandidataDaManchete[]; indiceDaOriginal: number };

/** Abre a avaliação da manchete. Falha ao ler o contexto não segura o post: devolve null. */
async function abrirAvaliacao(
  escrita: Tarefa,
  auditoriaId: string,
  copy: CopyDoPost,
  variacoes: Variacao[],
  material: MaterialDaEscrita,
  deps: DepsDoPost,
): Promise<Tarefa | null> {
  try {
    const contexto = await deps.contextoDaManchete!(escrita.projectId, escrita.editionDate);
    const { candidatas, indiceDaOriginal } = candidatasParaAvaliar(copy.headline, variacoes);
    return await deps.tarefas.abrir({
      projectId: escrita.projectId,
      editionDate: escrita.editionDate,
      tipo: TIPO_DA_AVALIACAO,
      chave: `${escrita.chave}#manchete`,
      instrucao: instrucaoDaAvaliacao({ candidatas, pacote: material.pacote, ...contexto }),
      material: { escrita: escrita.id, auditoria: auditoriaId, storyId: escrita.chave, candidatas, indiceDaOriginal } satisfies MaterialDaAvaliacao,
      esquema: ESQUEMA_DA_AVALIACAO,
    });
  } catch (e) {
    console.warn(`[MANCHETE] ${escrita.chave}: a avaliação não abriu (${e instanceof Error ? e.message : String(e)})`);
    return null;
  }
}

/**
 * A manchete escolhida pelo avaliador, se ela passar nas mesmas guardas
 * deterministas da esteira. A ordem é da maior nota para a menor; a primeira
 * que passa fica. A original já passou, então ela é o piso.
 */
async function entregarAvaliacao(tarefa: Tarefa, resultado: unknown, quem: string, deps: DepsDoPost): Promise<ResultadoDaEntrega> {
  const m = tarefa.material as MaterialDaAvaliacao;
  const lido = AvaliacaoDaMancheteSchema.safeParse(resultado);
  const faltam = lido.success ? m.candidatas.filter((c) => !lido.data.notas.some((n) => n.indice === c.indice)) : [];
  if (!lido.success || faltam.length) {
    const motivos = [
      lido.success
        ? `faltou nota para as candidatas ${faltam.map((c) => c.indice).join(", ")}`
        : `a resposta não cabe no esquema da avaliação: ${lido.error.issues[0]?.message ?? ""}`,
    ];
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  await deps.tarefas.entregar(tarefa.id, lido.data, quem);

  const escrita = await deps.tarefas.porId(m.escrita);
  if (!escrita) throw new Error(`a escrita ${m.escrita} desta avaliação não existe`);
  const material = escrita.material as MaterialDaEscrita;
  const anterior = escrita.resultado as ResultadoDaEscrita;
  const original = anterior.copy.headline;
  const contexto = await contextoDaGuarda(material, deps);
  const notas = new Map(lido.data.notas.map((n) => [n.indice, n]));

  let escolhida = original;
  for (const c of ordemDasCandidatas(m.candidatas, lido.data, m.indiceDaOriginal)) {
    if (c.indice === m.indiceDaOriginal) break;
    const copy = { ...anterior.copy, headline: c.texto, destaque: destaqueParaAManchete(anterior.copy.destaque ?? "", c.texto) };
    const extras = material.carrossel
      ? [
          ...conferirDestaque(copy.destaque, copy.headline),
          ...conferirLinguagemDoCarrossel(copy.headline, (copy as CopyDoCarrossel).slides, montarLegenda(copy)),
        ]
      : [];
    if (extras.length) continue;
    const veredicto = avaliarPostSocial(copy, { ...contexto, problemasDoFormato: [] }, anterior.reparos);
    if (veredicto.passed) {
      escolhida = c.texto;
      break;
    }
  }

  const daEscolhida = m.candidatas.find((c) => c.texto === escolhida);
  const nota = daEscolhida ? notas.get(daEscolhida.indice) : undefined;
  const manchete = { original, escolhida, nota: nota ? totalDaNota(nota) : null, motivo: nota?.motivo ?? "" };
  if (escolhida === original) return marcarPronto(escrita, anterior, original, manchete, m.auditoria, deps);

  /*
   * A guarda determinista confere número, nome e forma, e não confere
   * afirmação: "USCIS acaba com a fila" passaria por ela. A manchete nova vai
   * à mesma auditoria semântica da escrita antes de valer; reprovada, fica a
   * original, que já foi auditada.
   */
  await deps.tarefas.anotar(escrita.id, { ...anterior, manchete } satisfies ResultadoDaEscrita);
  const auditoria = await deps.tarefas.abrir({
    projectId: escrita.projectId,
    editionDate: escrita.editionDate,
    tipo: "auditar_post",
    chave: `${escrita.chave}#manchete-nova`,
    instrucao: {
      system: montarSystemDeClaims({ comEscopo: true }),
      user: montarUserDeClaims([{ indice: 0, titulo: escolhida, texto: escolhida, pacote: material.pacote }], { pacoteUmaVez: true }),
      orientacao: ORIENTACAO_DA_AUDITORIA,
    },
    material: { escrita: escrita.id, storyId: escrita.chave, mancheteNova: escolhida, auditoriaDaEscrita: m.auditoria },
    esquema: ESQUEMA_DA_AUDITORIA,
  });
  return { ok: true, desfecho: "auditar", tarefa: auditoria };
}

async function marcarPronto(
  escrita: Tarefa,
  anterior: ResultadoDaEscrita,
  headline: string,
  manchete: NonNullable<ResultadoDaEscrita["manchete"]>,
  auditoria: string,
  deps: DepsDoPost,
): Promise<ResultadoDaEntrega> {
  const em = (deps.agora ? deps.agora() : new Date()).toISOString();
  await deps.tarefas.anotar(escrita.id, {
    ...anterior,
    copy: { ...anterior.copy, headline, destaque: destaqueParaAManchete(anterior.copy.destaque ?? "", headline) },
    manchete: { ...manchete, escolhida: headline },
    pronto: { auditoria, em },
  } satisfies ResultadoDaEscrita);
  return { ok: true, desfecho: "pronto", storyId: escrita.chave };
}

/** A auditoria da manchete escolhida pelo avaliador: aprovada, vale; reprovada, volta a original. */
async function entregarAuditoriaDaManchete(tarefa: Tarefa, aceita: ClaimsAceitas, deps: DepsDoPost): Promise<ResultadoDaEntrega> {
  const m = tarefa.material as { escrita: string; mancheteNova: string; auditoriaDaEscrita: string };
  const escrita = await deps.tarefas.porId(m.escrita);
  if (!escrita) throw new Error(`a escrita ${m.escrita} desta auditoria não existe`);
  const material = escrita.material as MaterialDaEscrita;
  const anterior = escrita.resultado as ResultadoDaEscrita;
  const manchete = anterior.manchete ?? { original: anterior.copy.headline, escolhida: m.mancheteNova, nota: null, motivo: "" };
  const { problemas } = await auditarEstatico(
    { titulo: m.mancheteNova, texto: m.mancheteNova, pacote: material.pacote },
    { auditor: async () => ({ ...aceita, custoUsd: 0, tokens: 0, erro: null }) },
  );
  if (problemas.length) {
    return marcarPronto(escrita, anterior, manchete.original, { ...manchete, motivo: `a escolhida foi reprovada na auditoria: ${motivosDo({ issues: problemas } as never).join("; ")}` }, m.auditoriaDaEscrita, deps);
  }
  return marcarPronto(escrita, anterior, m.mancheteNova, manchete, tarefa.id, deps);
}

/**
 * Recebe a entrega de uma tarefa do post. O que não cabe no esquema volta
 * como reparo da própria tarefa, nunca como exceção: o Claude precisa saber o
 * que corrigir.
 */
export async function entregarTarefaDoPost(
  projeto: Project,
  pedido: { id: string; resultado: unknown; quem: string },
  deps: DepsDoPost,
): Promise<ResultadoDaEntrega | { ok: false; error: string }> {
  const tarefa = await deps.tarefas.porId(pedido.id);
  if (!tarefa || tarefa.projectId !== projeto.id) return erro("tarefa não encontrada neste projeto");
  if (tarefa.estado !== "aberta" && tarefa.estado !== "reparar") {
    return erro(`a tarefa está "${tarefa.estado}" e não aceita entrega`);
  }
  if (tarefa.tipo === "escrever_post") return entregarEscrita(tarefa, pedido.resultado, pedido.quem, deps);
  if (tarefa.tipo === "auditar_post") return entregarAuditoria(tarefa, pedido.resultado, pedido.quem, deps);
  if (tarefa.tipo === TIPO_DA_AVALIACAO) return entregarAvaliacao(tarefa, pedido.resultado, pedido.quem, deps);
  return erro(`a entrega de "${tarefa.tipo}" ainda não existe`);
}
