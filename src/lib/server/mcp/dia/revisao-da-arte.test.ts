import { describe, expect, it, vi } from "vitest";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import type { Project } from "@/lib/server/projects";
import { criarFilaEmMemoria } from "@/lib/server/aprovacao/fila-memoria";
import type { ProjetoDaFila } from "@/lib/server/aprovacao/fila";
import type { AssetVisual } from "@/lib/server/visual/tipos";
import { tarefasEmMemoria, type Tarefa } from "../tarefas-store";
import { propagarFotoDaPauta, type DepsDaPropagacao } from "../propagar-foto";
import { proximoPassoDoDia, type DepsDoDiretor } from "./diretor";
import { planosEmMemoria, PLANO_VAZIO } from "./plano-store";
import {
  abrirRevisao,
  decidirRevisao,
  entregarRevisao,
  fatorDeAmpliacao,
  instrucaoDaRevisao,
  MAXIMO_DE_REFACOES_DA_ARTE,
  revisoesDaPeca,
  type DepsDaEntregaDaRevisao,
  type MaterialDaRevisao,
} from "./revisao-da-arte";

/*
 * O revisor de enquadramento por canal e a foto que vai a todos os canais
 * (08/12/2026). O dono devolveu capa por capa nos 20 carrosséis de 08/12, e
 * pediu que a troca de foto de um post valesse na newsletter e no portal.
 */

const DIA = "2026-12-08";

function material(over: Partial<MaterialDaRevisao> = {}): MaterialDaRevisao {
  return {
    storyId: "s1",
    canal: "post",
    rodada: 1,
    manchete: "Trump anuncia tarifa",
    reprovacoesAntes: 0,
    versao: "v1",
    imagens: [{ rotulo: "capa", url: "https://x/capa.png", largura: 720 }],
    ...over,
  };
}

async function revisaoEntregue(tarefas: ReturnType<typeof tarefasEmMemoria>, m: MaterialDaRevisao, aprovada: boolean): Promise<Tarefa> {
  const t = await abrirRevisao("p1", DIA, m, "", tarefas);
  await tarefas.entregar(t.id, { aprovada, problemas: aprovada ? [] : ["rosto cortado"], acao: aprovada ? "ok" : "trocar_foto" }, "teste");
  return (await tarefas.doDia("p1", DIA)).find((x) => x.id === t.id)!;
}

describe("quando o revisor de arte abre", () => {
  it("abre a primeira rodada da peça que nunca foi revista", () => {
    expect(decidirRevisao([], "v1")).toEqual({ abrir: 1, reprovacoesAntes: 0 });
  });

  it("não abre de novo a mesma versão, aprovada ou reprovada", async () => {
    const tarefas = tarefasEmMemoria();
    await revisaoEntregue(tarefas, material(), true);
    expect(decidirRevisao(revisoesDaPeca(await tarefas.doDia("p1", DIA), "s1", "post"), "v1")).toBeNull();
  });

  it("abre a rodada seguinte quando a peça mudou (refação ou troca de foto do dono)", async () => {
    const tarefas = tarefasEmMemoria();
    await revisaoEntregue(tarefas, material(), false);
    expect(decidirRevisao(revisoesDaPeca(await tarefas.doDia("p1", DIA), "s1", "post"), "v2")).toEqual({ abrir: 2, reprovacoesAntes: 1 });
  });

  it("não abre com uma revisão ainda aberta", async () => {
    const tarefas = tarefasEmMemoria();
    await abrirRevisao("p1", DIA, material(), "", tarefas);
    expect(decidirRevisao(revisoesDaPeca(await tarefas.doDia("p1", DIA), "s1", "post"), "v2")).toBeNull();
  });

  it("para depois da terceira reprovação: dali quem decide é o dono", async () => {
    const tarefas = tarefasEmMemoria();
    for (let r = 1; r <= MAXIMO_DE_REFACOES_DA_ARTE + 1; r++) await revisaoEntregue(tarefas, material({ rodada: r, versao: `v${r}` }), false);
    expect(decidirRevisao(revisoesDaPeca(await tarefas.doDia("p1", DIA), "s1", "post"), "v9")).toBeNull();
  });

  it("cada canal tem a sua conta: a revisão do post não conta para a matéria", async () => {
    const tarefas = tarefasEmMemoria();
    await revisaoEntregue(tarefas, material(), true);
    expect(decidirRevisao(revisoesDaPeca(await tarefas.doDia("p1", DIA), "s1", "artigo"), "capa.jpg")).toEqual({ abrir: 1, reprovacoesAntes: 0 });
  });
});

function depsDaEntrega(tarefas: ReturnType<typeof tarefasEmMemoria>) {
  const d = {
    tarefas,
    moverRecorte: vi.fn(async () => null),
    pedirFotoNova: vi.fn(async () => null),
    devolverAAguardando: vi.fn(async () => {}),
    marcarAviso: vi.fn(async () => {}),
  } satisfies DepsDaEntregaDaRevisao;
  return d;
}

describe("a entrega do revisor de arte", () => {
  it("aprovada não mexe na peça", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material(), "", tarefas);
    const d = depsDaEntrega(tarefas);
    const r = await entregarRevisao(t, { aprovada: true, problemas: [], acao: "ok" }, "teste", d);
    expect(r.desfecho).toBe("aprovada");
    expect(d.devolverAAguardando).not.toHaveBeenCalled();
    expect(d.pedirFotoNova).not.toHaveBeenCalled();
  });

  it("trocar_foto devolve a peça para aguardando e pede uma foto que sirva nos três canais", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material({ canal: "artigo" }), "", tarefas);
    const d = depsDaEntrega(tarefas);
    const r = await entregarRevisao(t, { aprovada: false, problemas: ["o rosto sai do card"], acao: "trocar_foto", foto_nova_precisa: "Trump de perto" }, "teste", d);
    expect(r.desfecho).toBe("refazendo");
    expect(d.devolverAAguardando).toHaveBeenCalledWith("p1", DIA, "s1", "artigo", expect.stringContaining("o rosto sai do card"));
    const motivos = d.pedirFotoNova.mock.calls[0][3] as string[];
    expect(motivos.join(" ")).toContain("Trump de perto");
    expect(motivos.join(" ")).toMatch(/4:5.*1080x1350.*16:9.*600x360/);
  });

  it("mover_recorte no post move o foco, sem pedir foto nova", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material(), "", tarefas);
    const d = depsDaEntrega(tarefas);
    await entregarRevisao(t, { aprovada: false, problemas: ["rosto embaixo do texto"], acao: "mover_recorte", foco: { x: 0.5, y: 0.2 } }, "teste", d);
    expect(d.moverRecorte).toHaveBeenCalledWith("p1", DIA, "s1", { x: 0.5, y: 0.2 });
    expect(d.pedirFotoNova).not.toHaveBeenCalled();
  });

  it("a terceira reprovação marca a peça no painel e não refaz mais", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material({ rodada: 3, reprovacoesAntes: MAXIMO_DE_REFACOES_DA_ARTE }), "", tarefas);
    const d = depsDaEntrega(tarefas);
    const r = await entregarRevisao(t, { aprovada: false, problemas: ["ainda cortado"], acao: "trocar_foto" }, "teste", d);
    expect(r.desfecho).toBe("marcada");
    expect(d.marcarAviso).toHaveBeenCalledWith("p1", DIA, "s1", "post", expect.stringMatching(/^REVISAO_DA_ARTE: /));
    expect(d.pedirFotoNova).not.toHaveBeenCalled();
  });

  it("aprovada com ação diferente de ok não passa como aprovada", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material(), "", tarefas);
    const d = depsDaEntrega(tarefas);
    const r = await entregarRevisao(t, { aprovada: true, problemas: ["corte"], acao: "trocar_foto" }, "teste", d);
    expect(r.desfecho).toBe("refazendo");
  });

  it("resposta fora do esquema volta para reparo", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material(), "", tarefas);
    const r = await entregarRevisao(t, { veredito: "bom" }, "teste", depsDaEntrega(tarefas));
    expect(r.desfecho).toBe("reparar");
  });
});

/*
 * A mesa do carrossel (14/12/2026): o enquadrador que conhece produto e foto
 * estourada, a troca da foto de UM slide sem perder a capa aprovada, e o
 * curador que pode promover a foto de um slide para a capa.
 */
describe("a mesa do carrossel no revisor de arte", () => {
  it("mede a ampliação como o object-fit cover: a maior das duas escalas", () => {
    expect(fatorDeAmpliacao(2160, 2700)).toBe(0.5);
    expect(fatorDeAmpliacao(640, 427)).toBe(3.16); // a foto deitada pequena: a altura manda
    expect(fatorDeAmpliacao(0, 100)).toBeNull();
  });

  it("a instrução conhece produto, foto estourada e cada slide, e mostra a ampliação medida", () => {
    const i = instrucaoDaRevisao(material({ manchete: "Google lança óculos com IA", ampliacoes: [{ rotulo: "capa", fator: 2.8 }] }), "");
    const user = String(i.user);
    expect(user).toMatch(/PRODUTO.*INTEIRO/);
    expect(user).toMatch(/estourada/);
    expect(user).toMatch(/Em CADA slide/);
    expect(user).toContain("- capa: 2.8x");
    expect(user).toMatch(/CURADORIA DA CAPA/);
  });

  it("a capa esticada acima do máximo reprova mesmo com o revisor aprovando", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material({ ampliacoes: [{ rotulo: "capa", fator: 2.8 }] }), "", tarefas);
    const d = depsDaEntrega(tarefas);
    const r = await entregarRevisao(t, { aprovada: true, problemas: [], acao: "ok" }, "teste", d);
    expect(r.desfecho).toBe("refazendo");
    expect((d.pedirFotoNova.mock.calls[0][3] as string[]).join(" ")).toContain("esticada 2.8x");
  });

  it("slide esticado não derruba a capa sozinho: fica com o olho do revisor", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material({ ampliacoes: [{ rotulo: "slide 2", fator: 3 }] }), "", tarefas);
    const r = await entregarRevisao(t, { aprovada: true, problemas: [], acao: "ok" }, "teste", depsDaEntrega(tarefas));
    expect(r.desfecho).toBe("aprovada");
  });

  it("trocar_foto_do_slide mantém a capa e pede só a foto daquele slide", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material(), "", tarefas);
    const d = depsDaEntrega(tarefas);
    const r = await entregarRevisao(
      t,
      { aprovada: false, problemas: ["slide 3: o Bessent aparece cortado"], acao: "trocar_foto_do_slide", slide: 3, foto_nova_precisa: "Bessent de frente" },
      "teste",
      d,
    );
    expect(r.desfecho).toBe("refazendo");
    const motivos = (d.pedirFotoNova.mock.calls[0][3] as string[]).join(" ");
    expect(motivos).toMatch(/MESMA capa/);
    expect(motivos).toContain("foto 2 de `extras`");
    expect(motivos).toContain("Bessent de frente");
  });

  it("usar_slide_na_capa pede a foto do slide como capa e outra para o slide", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material(), "", tarefas);
    const d = depsDaEntrega(tarefas);
    await entregarRevisao(t, { aprovada: false, problemas: ["a capa é plano aberto"], acao: "usar_slide_na_capa", slide: 2 }, "teste", d);
    const motivos = (d.pedirFotoNova.mock.calls[0][3] as string[]).join(" ");
    expect(motivos).toMatch(/Use como CAPA a foto que hoje está no slide 2/);
  });

  it("ação de slide fora do post, ou sem o número, volta para reparo", async () => {
    const tarefas = tarefasEmMemoria();
    const t = await abrirRevisao("p1", DIA, material({ canal: "artigo" }), "", tarefas);
    const r = await entregarRevisao(t, { aprovada: false, problemas: ["x"], acao: "trocar_foto_do_slide", slide: 2 }, "teste", depsDaEntrega(tarefas));
    expect(r.desfecho).toBe("reparar");
    const t2 = await abrirRevisao("p1", DIA, material({ storyId: "s2" }), "", tarefas);
    const r2 = await entregarRevisao(t2, { aprovada: false, problemas: ["x"], acao: "usar_slide_na_capa" }, "teste", depsDaEntrega(tarefas));
    expect(r2.desfecho).toBe("reparar");
  });
});

describe("o diretor abre a revisão depois de a peça entrar na fila", () => {
  const projeto = { id: "p1", slug: "teste", timezone: "America/Sao_Paulo", settings: {} } as unknown as Project;
  const candidata = (storyId: string) =>
    ({ storyId, title: `Pauta ${storyId}`, factualPackage: { verified_facts: ["x"] }, id: `c-${storyId}`, projectId: "p1" }) as unknown as CandidataPersistida;

  async function montar(revisarArte: DepsDoDiretor["revisarArte"]) {
    const tarefas = tarefasEmMemoria();
    const planos = planosEmMemoria();
    const plano = await planos.doDia("p1", DIA);
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "pronto", itens: { ...PLANO_VAZIO, posts: ["s1"], formatos: { s1: "carrossel" } } as never });
    const d = {
      tarefas,
      planos,
      abrirTriagem: async () => [],
      abrirPlano: async () => ({}) as never,
      abrirComplemento: async () => null,
      pecasDoInstagram: async () => 5,
      candidatas: async () => new Map([["s1", candidata("s1")]]),
      foto: async () => ({ status: "SELECTED" }) as never,
      abrirFoto: async () => null,
      abrirPacote: async () => null,
      reels: async () => [],
      escolherReel: async () => true,
      verificarPeloPlano: async () => {},
      postAgendado: async () => true,
      iniciarPost: async () => ({ erro: "não" }),
      agendarPost: async () => ({ ok: true }),
      artigoGravado: async () => true,
      iniciarArtigo: async () => ({ erro: "não" }),
      newsletterGravada: async () => true,
      avancarNewsletter: async () => ({ pronta: true }),
      revisarArte,
    } as DepsDoDiretor;
    return { d, tarefas };
  }

  it("o post já na fila ganha a revisão de arte", async () => {
    let tarefas!: ReturnType<typeof tarefasEmMemoria>;
    const { d, tarefas: t } = await montar(async (p, data, storyId, canal) =>
      canal === "post" ? abrirRevisao(p.id, data, material({ storyId }), "", tarefas) : null,
    );
    tarefas = t;
    const passo = await proximoPassoDoDia(projeto, DIA, d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("revisar_arte");
  });

  it("a revisão que falha ao abrir vira aviso e não segura o dia", async () => {
    const { d } = await montar(async () => {
      throw new Error("sem rede");
    });
    const passo = await proximoPassoDoDia(projeto, DIA, d);
    expect(passo.tipo).not.toBe("tarefa");
    expect(passo.avisos?.join(" ")).toContain("revisão de arte (post) não abriu");
  });
});

describe("a foto trocada vai a todos os canais da pauta", () => {
  const projeto = { id: "p1" } as unknown as ProjetoDaFila;
  const asset = { imageUrl: "https://x/nova.jpg" } as AssetVisual;

  async function montar() {
    const store = criarFilaEmMemoria();
    const nova = (ramo: "post" | "artigo" | "newsletter", pecaId: string) =>
      store.inserir({ projectId: "p1", ramo, pecaId, hashArtefato: `h-${pecaId}`, publicarEm: null, avisos: [], resumo: {} });
    const post = await nova("post", "post-1");
    const artigo = await nova("artigo", "art-1");
    const newsletter = await nova("newsletter", "nl-1");
    const trocadas: string[] = [];
    const deps: DepsDaPropagacao = {
      pecasDaPauta: async () => [...store.aprovacoes],
      gravarFotoDaPauta: vi.fn(async () => {}),
      trocarNaPeca: async (a) => (trocadas.push(a.pecaId), null),
      fila: { store, pecas: { ler: async (_r: string, id: string) => ({ hashAtual: `novo-${id}`, texto: "", titulo: "" }) } as never },
    };
    return { store, deps, trocadas, post, artigo, newsletter };
  }

  it("troca nos outros canais e não na peça de origem", async () => {
    const { deps, trocadas, post } = await montar();
    await propagarFotoDaPauta(projeto, "s1", asset, deps, { ramo: "post", pecaId: post.pecaId });
    expect(trocadas.sort()).toEqual(["art-1", "nl-1"]);
    expect(deps.gravarFotoDaPauta).toHaveBeenCalled();
  });

  it("a peça aprovada continua aprovada, com o hash da versão nova", async () => {
    const { store, deps, artigo } = await montar();
    await store.atualizar(artigo.id, { estado: "aprovada" });
    const d = await propagarFotoDaPauta(projeto, "s1", asset, deps);
    const linha = await store.porId(artigo.id);
    expect(linha?.estado).toBe("aprovada");
    expect(linha?.hashArtefato).toBe("novo-art-1");
    expect(d.find((x) => x.pecaId === "art-1")?.motivo).toContain("aprovação mantida");
  });

  it("não toca na peça cancelada, na que está sendo refeita nem na newsletter já enviada", async () => {
    const { store, deps, trocadas, post, artigo, newsletter } = await montar();
    await store.atualizar(post.id, { estado: "cancelada" });
    await store.atualizar(artigo.id, { estado: "refazendo" });
    await store.atualizar(newsletter.id, { estado: "aprovada", liberadoEm: "2026-12-08T09:07:00Z" });
    await propagarFotoDaPauta(projeto, "s1", asset, deps);
    expect(trocadas).toEqual([]);
  });

  it("com a foto já gravada pela entrega, não sobrescreve a da pauta", async () => {
    const { deps } = await montar();
    await propagarFotoDaPauta(projeto, "s1", asset, deps, undefined, { fotoJaGravada: true });
    expect(deps.gravarFotoDaPauta).not.toHaveBeenCalled();
  });
});
