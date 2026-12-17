import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import { registroPublicavel } from "@/lib/server/acervo-externo/worker";
import { agruparAvisos } from "@/lib/server/aprovacao/avisos-legiveis";
import { aprovar } from "@/lib/server/aprovacao/fila";
import { avisosComAFoto } from "@/lib/server/aprovacao/manutencao";
import { depsDaFila, projetoDaFila } from "@/lib/server/aprovacao/integracao";
import { previaDoPost } from "@/lib/server/aprovacao/previa";
import { assetDoRegistro } from "@/lib/server/visual/acervo/worker-remoto";
import { agenciaDaFoto, comDireitosDeAgora, direitosDaWeb, restricaoExplicita, tamanhoServe } from "@/lib/server/visual/direitos";
import type { AssetVisual, ResultadoVisual } from "@/lib/server/visual/tipos";
import { abrirFoto, candidatasDaFoto, entregarFoto } from "./dia/fotos";
import { visualGravavel } from "./dia/material";
import { candidatasParaOPainel } from "./fotos-da-peca";
import { agendarPost, type DepsDoAgendamento } from "./post/agendar";
import type { MaterialDaEscrita } from "./post/fluxo";
import { papeisPara } from "@/lib/server/social/carrossel/estrutura";
import { tarefasEmMemoria } from "./tarefas-store";

const ENV = { NEXT_PUBLIC_SITE_URL: "https://euajournal.com" };
const REGISTRO = {
  hash_url: "0123456789abcdef",
  pauta: "USCIS",
  url_materia: "https://apnews.com/article/uscis-1",
  credito: "AP Photo/Jacquelyn Martin",
  legenda_completa: "The USCIS headquarters in Washington, December 15, 2026.",
  data_coleta: "2026-12-16",
  largura: 1080,
  altura: 720,
  fonte: "ap",
};
const COMMONS = {
  source: "wikimedia_commons",
  imageUrl: "https://upload.wikimedia.org/a.jpg",
  sourcePageUrl: "https://commons.wikimedia.org/wiki/File:A.jpg",
  author: "Gage Skidmore",
  attribution: "Foto: Gage Skidmore / Wikimedia Commons / CC BY-SA",
  license: "CC BY-SA 4.0",
  rightsStatus: "verified",
  width: 3000,
  height: 2000,
  metadata: {},
} as unknown as AssetVisual;

describe("tamanho, agência e direitos", () => {
  it("1.000 px é o mínimo, sem piso de altura que derrube a foto deitada", () => {
    expect(tamanhoServe(1000, 667)).toBe(true);
    expect(tamanhoServe(1199, 800)).toBe(true);
    expect(tamanhoServe(999, 1400)).toBe(false);
    expect(tamanhoServe(3000, 900)).toBe(false);
    expect(registroPublicavel(REGISTRO)).toBe(true);
  });

  it("a agência sai do crédito, da fonte ou do site, e não é sempre a Reuters", () => {
    expect(agenciaDaFoto({ credito: "AP Photo/Fulana" })).toBe("AP");
    expect(agenciaDaFoto({ credito: "REUTERS/Kent Nishimura/File Photo" })).toBe("Reuters");
    expect(agenciaDaFoto({ credito: "Kevin Dietsch/Getty Images" })).toBe("Getty Images");
    expect(agenciaDaFoto({ credito: "Fulana", fonte: "ap" })).toBe("AP");
    expect(agenciaDaFoto({ credito: "", pagina: "https://www.reuters.com/a" })).toBe("Reuters");
  });

  it("só a proibição escrita pela fonte descarta; revenda e arquivo ficam para o dono", () => {
    expect(restricaoExplicita("NO SOCIAL MEDIA. MANDATORY CREDIT")).toMatch(/rede social/);
    expect(restricaoExplicita("BRAZIL OUT")).toMatch(/Brasil/);
    expect(restricaoExplicita("NO RESALES. NO ARCHIVES")).toBeNull();
    expect(registroPublicavel({ ...REGISTRO, legenda_completa: "Photo. NO COMMERCIAL USE" })).toBe(false);
  });

  it("a foto do banco guardada como verificada, sem licença, é relida como pendente", () => {
    const antiga = { source: "acervo_worker", author: "REUTERS/Yara Nardi", license: "Reuters editorial", rightsStatus: "verified", metadata: {} };
    expect(comDireitosDeAgora(antiga, {})).toMatchObject({ license: "", rightsStatus: "needs_review", metadata: { agencia: "Reuters", creditoOriginal: "REUTERS/Yara Nardi" } });
    expect(comDireitosDeAgora(antiga, { AGENCIAS_LICENCIADAS: "Reuters" }).rightsStatus).toBe("verified");
  });

  it("foto da web sem licença fica pendente; a não comercial é recusada; a aberta passa", () => {
    expect(direitosDaWeb("", "AFP", {})).toEqual({ status: "needs_review" });
    expect(direitosDaWeb("CC BY-NC 2.0", "", {}).recusa).toBeTruthy();
    expect(direitosDaWeb("CC BY 2.0", "", {}).status).toBe("verified");
    expect(direitosDaWeb("", "AFP", { AGENCIAS_LICENCIADAS: "Reuters, AFP" }).status).toBe("verified");
  });
});

// ---------------------------------------------------------------------------

type Linha = Record<string, unknown>;

/** Um banco pequeno e com memória: o caminho inteiro grava e relê, e nada é fingido no meio. */
function bancoEmMemoria() {
  const tabelas: Record<string, Linha[]> = {};
  let n = 0;
  const client = {
    from(tabela: string) {
      const linhas = (tabelas[tabela] ??= []);
      const filtros: Array<(l: Linha) => boolean> = [];
      let acao: "select" | "insert" | "update" = "select";
      let valores: Linha[] = [];
      let unico = false;
      const b: Record<string, unknown> = {};
      const f = (r: (l: Linha) => boolean) => (filtros.push(r), b);
      b.eq = (c: string, v: unknown) => f((l) => l[c] === v);
      b.neq = (c: string, v: unknown) => f((l) => l[c] !== v);
      b.in = (c: string, v: unknown[]) => f((l) => v.includes(l[c]));
      b.is = (c: string, v: unknown) => f((l) => (l[c] ?? null) === v);
      b.gte = (c: string, v: string) => f((l) => String(l[c] ?? "") >= v);
      b.lte = (c: string, v: string) => f((l) => String(l[c] ?? "") <= v);
      b.lt = (c: string, v: string) => f((l) => String(l[c] ?? "") < v);
      for (const m of ["order", "limit", "select", "not", "contains"]) b[m] = () => b;
      b.insert = b.upsert = (v: Linha | Linha[]) => ((acao = "insert"), (valores = Array.isArray(v) ? v : [v]), b);
      b.update = (v: Linha) => ((acao = "update"), (valores = [v]), b);
      b.single = b.maybeSingle = () => ((unico = true), b);
      b.then = (ok: (v: unknown) => unknown) => {
        let saida: Linha[];
        if (acao === "insert") {
          saida = valores.map((v) => ({ id: `${tabela}-${(n += 1)}`, created_at: "2026-12-16T12:00:00Z", estado: "aguardando", refazimentos: 0, automatica: false, ...v }));
          linhas.push(...saida);
        } else {
          saida = linhas.filter((l) => filtros.every((r) => r(l)));
          if (acao === "update") for (const l of saida) Object.assign(l, valores[0]);
        }
        // O apelido que o PostgREST devolve para `content_json->falta_a_foto`.
        const lidas = saida.map((l) => ({ ...l, falta_a_foto: (l.content_json as Linha | undefined)?.falta_a_foto }));
        return Promise.resolve({ data: unico ? (lidas[0] ?? null) : lidas, error: null }).then(ok);
      };
      return b;
    },
  };
  return { client: client as unknown as SupabaseClient, tabelas };
}

const PACOTE = {
  verified_facts: ["O USCIS ampliou o prazo de renovação automática da permissão de trabalho de 180 para 540 dias."],
  people: [], organizations: ["USCIS"], places: [], dates: [], numbers: ["540 dias", "180 dias"], gaps: [],
  source_urls: ["https://www.uscis.gov/a"],
  texto_de_origem: "O USCIS informou que o prazo de renovação automática da permissão de trabalho passa de 180 para 540 dias.",
};
const COPY = {
  headline: "USCIS amplia prazo do EAD para 540 dias", destaque: "540 dias",
  gancho: "O USCIS ampliou o prazo de renovação automática da permissão de trabalho de 180 para 540 dias.",
  paragrafos: [], fato_principal: "", contexto: "", informacao_util: "", ressalva: "", cta: "", hashtags: [],
  slides: [{ titulo: "", corpo: "O prazo de renovação automática passa de 180 para 540 dias.", bullets: [], lado_a: "", lado_b: "" }],
};
const CANDIDATA = {
  id: "c1", status: "approved",
  verificacao: { status: "confirm", motivo: "ok", divergencias: [], verificadoEm: "2026-12-16T00:00:00Z", canal: "plano", inputHash: "h" },
} as unknown as CandidataPersistida;
const PROJETO = {
  id: "p1", slug: "teste", timezone: "America/Sao_Paulo",
  settings: { motor: "claude_mcp", capacidades: { social: "enforce", aprovacao: "enforce" } },
} as unknown as Project;
const DIA = "2026-12-17";
/** A medida do arquivo de cada foto: a da agência é 1080x720, a do Commons 3000x2000. */
const medir = async (url: string) => (url === COMMONS.imageUrl ? { largura: 3000, altura: 2000 } : { largura: 1080, altura: medidaDaAgencia });
let medidaDaAgencia = 720;

async function cenario() {
  const banco = bancoEmMemoria();
  const tarefas = tarefasEmMemoria();
  let foto: ResultadoVisual | null = null;
  const material = {
    versao: 1, data: DIA, origem: { projectId: "p1", postId: "" },
    pauta: { storyId: "s1", titulo: "USCIS amplia prazo do EAD", url: "https://www.uscis.gov/a", fonteNome: "USCIS", publicadoEm: "", resumo: PACOTE.texto_de_origem, categoria: "politica", eixo: "politica", pais: "EUA", atores: ["USCIS"], lugares: [], acontecimento: [] },
    pacote: PACOTE, visual: {}, candidateId: "c1", posicao: 2, keyword: "", hashtags: false,
    carrossel: { estrutura: "noticia_curta", papeis: papeisPara("noticia_curta", 3, false) },
  } as unknown as MaterialDaEscrita;
  const escrita = await tarefas.abrir({ projectId: "p1", editionDate: DIA, tipo: "escrever_post", chave: "s1", instrucao: {}, material: material as never, esquema: {} });
  await tarefas.entregar(escrita.id, { copy: COPY, reparos: 0, pronto: { auditoria: "a", em: "agora" } }, "x");
  const artefato = (i: number) => ({ index: i, url: `https://db.euajournal.com/${i}.jpg`, path: "", filename: `${i}.jpg`, mime: "image/jpeg", sha256: String(i).repeat(64), bytes: 1, largura: 1080, altura: 1350, otimizado: false });
  const deps: DepsDoAgendamento = {
    client: banco.client,
    tarefas,
    candidata: async () => CANDIDATA,
    fotoDaPauta: async () => foto,
    env: { VISUAL_RESOLVER_V2: "enforce", SOCIAL_V2_ENFORCE_LIBERADO: "true" },
    agora: () => new Date("2026-12-16T15:00:00Z"),
    medir,
    congelarCarrossel: (async (e: { slides: unknown[] }) => ({ ok: true, artefatos: e.slides.map((_, i) => artefato(i + 1)) })) as never,
  };
  return { banco, tarefas, deps, usarFoto: (r: ResultadoVisual) => (foto = r) };
}

/** A busca da esteira, com a foto da agência e a do Commons. */
async function abrirComAsDuas(tarefas: ReturnType<typeof tarefasEmMemoria>, registro = REGISTRO) {
  const daAgencia = assetDoRegistro(registro, "USCIS", ENV)!;
  const lista = await candidatasDaFoto(
    { storyId: "s1", titulo: "USCIS amplia prazo do EAD", resumo: "", categoria: "politica" },
    { consulta: "", objeto: "", falhou: false, motivo: "", custoUsd: 0 },
    { env: ENV } as never,
    (async (_p: unknown, o: { conferenciaVisual: (a: AssetVisual, c: unknown) => Promise<unknown> }) => o.conferenciaVisual(COMMONS, { papel: "assunto" })) as never,
    async () => null,
    async () => [daAgencia],
  );
  return abrirFoto(PROJETO, DIA, { storyId: "s1", titulo: "USCIS amplia prazo do EAD", resumo: "", categoria: "politica", candidatas: lista.map(({ asset: _a, ...r }) => r), assets: lista.map((x) => x.asset), fotosDoCarrossel: 1 }, tarefas);
}

describe("uma pauta com a foto da agência e outra opção", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://euajournal.com");
  });
  afterEach(() => {
    medidaDaAgencia = 720;
    vi.unstubAllEnvs();
  });

  const escolha = (capa: number, slide: number, mais = {}) => ({
    escolha: capa, descricao: "a sede", confianca: 90, foco: { x: 0.5, y: 0.3 }, extras: [{ escolha: slide, descricao: "outra", foco: { x: 0.5, y: 0.3 } }], ...mais,
  });

  it("a foto pequena volta para a próxima candidata, na capa e no slide (17/12/2026)", async () => {
    const { tarefas, usarFoto } = await cenario();
    const t = await abrirComAsDuas(tarefas);
    const gravadas: ResultadoVisual[] = [];
    const deps = { tarefas, medir, gravarFoto: async (_p: string, r: ResultadoVisual) => void (gravadas.push(r), usarFoto(r)) };
    const capa = await entregarFoto(t, escolha(0, 1), "claude", deps);
    expect(capa).toMatchObject({ desfecho: "reparar", motivos: [expect.stringMatching(/1080x720.*com tamanho para o slide: 1/)] });
    const slide = await entregarFoto(t, escolha(1, 0), "claude", deps);
    expect(slide).toMatchObject({ desfecho: "reparar", motivos: [expect.stringMatching(/foto 1 do carrossel: FOTO_PEQUENA/), expect.anything()] });
    expect(gravadas).toHaveLength(0);
  });

  it("nenhuma serve ao carrossel: a foto fica para a matéria e o post vira rascunho", async () => {
    const { banco, tarefas, deps, usarFoto } = await cenario();
    const t = await abrirComAsDuas(tarefas);
    const d = await entregarFoto(t, escolha(0, 1, { so_portal_e_newsletter: true }), "claude", { tarefas, medir, gravarFoto: async (_p, r) => void usarFoto(r) });
    expect(d).toMatchObject({ desfecho: "foto", comFoto: true });
    const r = await agendarPost(PROJETO, { storyId: "s1", data: DIA }, deps);
    expect(r).toMatchObject({ ok: true, semFoto: true });
    expect(banco.tabelas.social_posts).toMatchObject([{ status: "draft", content_json: { falta_a_foto: true } }]);
  });

  it("capa boa e nenhum slide com tamanho: rascunho, e não foto ampliada", async () => {
    const { banco, tarefas, deps, usarFoto } = await cenario();
    const t = await abrirComAsDuas(tarefas);
    // Sem medidor na entrega, como uma foto escolhida antes desta regra.
    await entregarFoto(t, escolha(1, 0), "claude", { tarefas, gravarFoto: async (_p, r) => void usarFoto(r) });
    expect(await agendarPost(PROJETO, { storyId: "s1", data: DIA }, deps)).toMatchObject({ ok: true, semFoto: true });
    expect(banco.tabelas.social_posts[0]).toMatchObject({ status: "draft", error_message: expect.stringMatching(/^FALTA A FOTO: sem foto para os slides/) });
  });

  it("as duas aparecem, com origem, medida, crédito e o estado da licença", async () => {
    const t = await abrirComAsDuas(tarefasEmMemoria());
    const noPainel = candidatasParaOPainel(t.material as never, COMMONS.imageUrl);
    expect(noPainel).toHaveLength(2);
    expect(noPainel[0]).toMatchObject({
      agencia: "AP", fotografo: "Jacquelyn Martin", creditoOriginal: "AP Photo/Jacquelyn Martin",
      pagina: REGISTRO.url_materia, largura: 1080, altura: 720, licencaPendente: true, foraDoCarrossel: true, emUso: false,
    });
    expect(noPainel[1]).toMatchObject({ fotografo: "Gage Skidmore", licenca: "CC BY-SA 4.0", licencaPendente: false, emUso: true });
    // O Claude lê o mesmo, e é avisado de que a pendência não é motivo de recusa.
    expect(String((t.instrucao as { user?: string }).user)).toMatch(/AP · AP Photo\/Jacquelyn Martin · 1080x720 · PEQUENA PARA O CARROSSEL \(só portal e newsletter\) · licença pendente/);
  });

  it("nenhuma serviu: o rascunho entra na revisão com 'falta foto para o carrossel' e não se aprova", async () => {
    const { banco, deps } = await cenario();
    const r = await agendarPost(PROJETO, { storyId: "s1", data: DIA }, deps);
    expect(r).toMatchObject({ ok: true, nota: expect.stringMatching(/falta foto para o carrossel/) });
    const [post] = banco.tabelas.social_posts;
    const [linha] = banco.tabelas.aprovacoes;
    expect(post).toMatchObject({ status: "draft", scheduled_at: null, asset_paths: [], title: COPY.headline });
    expect(String(linha.hash_artefato)).toMatch(/^[0-9a-f]{64}$/);
    expect(previaDoPost(post, { hashArtefato: String(linha.hash_artefato) })).toMatchObject({ faltaFoto: true, hashConfere: true, telas: [] });
    const p = projetoDaFila(PROJETO, "p1")!;
    expect(await aprovar(p, String(linha.id), "dono", depsDaFila(banco.client, p))).toMatchObject({ ok: false, motivo: expect.stringMatching(/falta foto para o carrossel/) });
    // Rodar o dia de novo não cria outro rascunho.
    await agendarPost(PROJETO, { storyId: "s1", data: DIA }, deps);
    expect(banco.tabelas.social_posts).toHaveLength(1);
  });

  it("escolhida a da agência: o post nasce, o crédito é dela, a licença fica pendente e o rascunho sai", async () => {
    medidaDaAgencia = 1400;
    const { banco, tarefas, deps, usarFoto } = await cenario();
    await agendarPost(PROJETO, { storyId: "s1", data: DIA }, deps);
    const t = await abrirComAsDuas(tarefas, { ...REGISTRO, altura: 1400 });
    const d = await entregarFoto(
      t,
      { escolha: 0, descricao: "a sede", confianca: 90, foco: { x: 0.5, y: 0.3 }, extras: [{ escolha: 1, descricao: "outra", foco: { x: 0.5, y: 0.3 } }] },
      "claude",
      { tarefas, gravarFoto: async (_p, r) => void usarFoto(r) },
    );
    expect(d).toMatchObject({ ok: true, desfecho: "foto", comFoto: true });

    const r = await agendarPost(PROJETO, { storyId: "s1", data: DIA }, deps);
    expect(r).toEqual(expect.objectContaining({ ok: true }));
    const [rascunho, post] = banco.tabelas.social_posts;
    expect(banco.tabelas.social_posts).toHaveLength(2);
    expect(String(post.caption)).toMatch(/Fotos: Jacquelyn Martin e Gage Skidmore$/);
    expect((post.content_json as { visual: Linha }).visual).toMatchObject({ agencia: "AP", creditoOriginal: "AP Photo/Jacquelyn Martin", rightsStatus: "needs_review", largura: 1080, altura: 1400, sourcePageUrl: REGISTRO.url_materia });
    expect(String(rascunho.error_message)).toMatch(/^CANCELADO/);

    const linha = banco.tabelas.aprovacoes.find((a) => a.peca_id === post.id)!;
    const { confira } = agruparAvisos(linha.avisos as never, "post");
    expect(confira.map((c) => c.frase).join(" ")).toMatch(/Foto sem licença cadastrada \(capa: AP Photo\/Jacquelyn Martin\)/);
  });

  it("trocada pela foto aberta, o aviso de licença da anterior sai", () => {
    const antes = [{ codigo: "LICENCA_PENDENTE", detalhe: "capa: AP" }, { codigo: "OUTRO", detalhe: "x" }];
    expect(avisosComAFoto(antes, {}, COMMONS)).toEqual([{ codigo: "OUTRO", detalhe: "x" }]);
    expect(avisosComAFoto(antes, {})).toEqual(antes);
    expect(visualGravavel({ asset: COMMONS } as ResultadoVisual)).toMatchObject({ rightsStatus: "verified", largura: 3000 });
  });
});
