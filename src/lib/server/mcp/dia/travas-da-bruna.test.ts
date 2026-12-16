import { describe, expect, it, vi } from "vitest";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import type { Project } from "@/lib/server/projects";
import { tarefasEmMemoria, TIPOS_DO_DIA_QUE_EXPIRAM } from "../tarefas-store";
import { chaveDe } from "../newsletter/fluxo";
import { pautaDaCandidata } from "@/lib/server/aprovacao/contexto-de-producao";
import { backendDireto, CHAMADA_LENTA_MS } from "../online";
import type { AcessoDoMcp } from "../tokens";
import { proximoPassoDoDia, type DepsDoDiretor } from "./diretor";
import { itensComLink } from "./link";
import { planosEmMemoria, PLANO_VAZIO } from "./plano-store";
import { abrirComPrazo } from "./triagem-com-prazo";
import { prioridadeDaEntrega } from "./servico";

/*
 * As travas que o Claude da Bruna relatou em 02/12/2026, cada uma reproduzida
 * com o caso real: a newsletter que voltava sem motivo, o post avulso e o
 * complemento parados atrás da newsletter aberta, a triagem de outro dia que
 * voltava com notícias velhas, a entrega repetida recusada e o "faça o dia"
 * que esgotava o tempo.
 */

const projeto = { id: "p1", slug: "teste", timezone: "America/Sao_Paulo", settings: {} } as unknown as Project;
const DIA = "2026-12-01";

function candidata(storyId: string): CandidataPersistida {
  return { storyId, title: `Pauta ${storyId}`, factualPackage: { verified_facts: ["x"] }, id: `c-${storyId}`, projectId: "p1" } as unknown as CandidataPersistida;
}

function deps(over: Partial<DepsDoDiretor> = {}) {
  const tarefas = tarefasEmMemoria();
  const planos = planosEmMemoria();
  const pool = new Map(["s1", "s2", "l1"].map((id) => [id, candidata(id)]));
  const agendados = new Set<string>();
  const abrir = (p: Project, data: string, tipo: string, chave: string, material: Record<string, unknown> = {}) =>
    tarefas.abrir({ projectId: p.id, editionDate: data, tipo: tipo as never, chave, instrucao: {}, material, esquema: {} });
  const d: DepsDoDiretor = {
    tarefas,
    planos,
    abrirTriagem: async (p, data, rodada) => [await abrir(p, data, "classificar", `triagem-${rodada ? `${rodada}-` : ""}1`)],
    abrirPlano: async (p, plano) => abrir(p, plano.data, "propor_plano", `plano-${plano.data}`, { planoId: plano.id }),
    abrirComplemento: async (p, plano, rodada, faltam) => abrir(p, plano.data, "propor_complemento", `complemento-${rodada}`, { planoId: plano.id, faltam }),
    pecasDoInstagram: async () => agendados.size,
    candidatas: async (_p, ids) => new Map(ids.filter((id) => pool.has(id)).map((id) => [id, pool.get(id)!])),
    foto: async () => ({ status: "SELECTED" }) as never,
    abrirFoto: async (p, plano, c) => abrir(p, plano.data, "escolher_foto", c.storyId),
    abrirPacote: async (p, data, c) => abrir(p, data, "extrair_pacote", c.storyId),
    reels: async () => [],
    escolherReel: async () => true,
    verificarPeloPlano: async () => {},
    postAgendado: async (_p, _d, id) => agendados.has(id),
    iniciarPost: async (p, data, id) => abrir(p, data, "escrever_post", id),
    agendarPost: async (_p, _d, id) => (agendados.add(id), { ok: true }),
    artigoGravado: async () => true,
    iniciarArtigo: async () => ({ erro: "sem" }),
    newsletterGravada: async () => false,
    avancarNewsletter: async (p, data) => ({ tarefa: await abrir(p, data, "escrever_newsletter", "nl-redacao") }),
    ...over,
  };
  return { d, tarefas, planos, agendados };
}

describe("a newsletter que voltava para refazer sem motivo", () => {
  it("a chave do pedido não muda com o carimbo de hora do material", () => {
    const user = (hora: string) => `{"category": "tecnologia", "published_at": "${hora}", "verified_facts": ["A Nvidia..."]}`;
    expect(chaveDe("redacao", DIA, "sys", user("2026-12-01T17:40:42.108Z"))).toBe(chaveDe("redacao", DIA, "sys", user("2026-12-01T17:40:58.981Z")));
    // O pedido que muda de verdade continua com outra chave.
    expect(chaveDe("redacao", DIA, "sys", user("2026-12-01T17:40:42.108Z"))).not.toBe(chaveDe("redacao", DIA, "sys", "outro pedido"));
  });

  it("a pauta da candidata leva a data gravada, nunca o relógio", () => {
    const c = { ...candidata("s1"), summary: "", classifiedAt: "2026-12-01T12:00:00Z", classificacao: null } as unknown as CandidataPersistida;
    expect(pautaDaCandidata(c).publicadoEm).toBe("2026-12-01T12:00:00Z");
  });
});

describe("nada fica parado atrás da newsletter aberta", () => {
  it("o post do link anda mesmo com a newsletter aberta", async () => {
    const { d, tarefas, planos } = deps({ postAgendado: async () => false });
    const plano = await planos.doDia("p1", DIA);
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "pronto", itens: itensComLink({ ...PLANO_VAZIO, posts: ["s1"] }, "l1", { formato: "reel", cena: "x" }) });
    await tarefas.abrir({ projectId: "p1", editionDate: DIA, tipo: "escrever_newsletter", chave: "nl-presa", instrucao: {}, material: {}, esquema: {} });
    const passo = await proximoPassoDoDia(projeto, DIA, d, { comecarODia: false, prioridade: ["l1"] });
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("escrever_post");
    expect(passo.tipo === "tarefa" && passo.tarefa.chave).toBe("l1");
  });

  it("a pauta do link passa na frente de outra tarefa aberta do dia", async () => {
    const { d, tarefas, planos } = deps({ postAgendado: async () => false });
    const plano = await planos.doDia("p1", DIA);
    await planos.atualizar(plano.id, { itens: itensComLink({ ...PLANO_VAZIO }, "l1", { formato: "reel", cena: "x" }) });
    await tarefas.abrir({ projectId: "p1", editionDate: DIA, tipo: "classificar", chave: "triagem-1", instrucao: {}, material: {}, esquema: {} });
    const passo = await proximoPassoDoDia(projeto, DIA, d, { comecarODia: false, prioridade: ["l1"] });
    expect(passo.tipo === "tarefa" && passo.tarefa.chave).toBe("l1");
  });

  it("o complemento abre antes da newsletter aberta", async () => {
    const { d, tarefas, planos, agendados } = deps();
    const plano = await planos.doDia("p1", DIA);
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "pronto", itens: { ...PLANO_VAZIO, posts: ["s1"], newsletter: ["s1"] } });
    agendados.add("s1");
    await tarefas.abrir({ projectId: "p1", editionDate: DIA, tipo: "escrever_newsletter", chave: "nl-presa", instrucao: {}, material: {}, esquema: {} });
    const passo = await proximoPassoDoDia(projeto, DIA, d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("propor_complemento");
  });

  it("a newsletter continua sendo pedida, no fim, quando o resto está feito", async () => {
    const { d, planos, agendados } = deps({ pecasDoInstagram: async () => 5 });
    const plano = await planos.doDia("p1", DIA);
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "pronto", itens: { ...PLANO_VAZIO, posts: ["s1"], newsletter: ["s1"] } });
    agendados.add("s1");
    const passo = await proximoPassoDoDia(projeto, DIA, d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("escrever_newsletter");
  });

  it("depois da foto, o post da mesma pauta é o próximo passo", () => {
    expect(prioridadeDaEntrega({ tipo: "escolher_foto", chave: "u_abc" })).toEqual(["u_abc"]);
    expect(prioridadeDaEntrega({ tipo: "auditar_post", chave: "u_abc#3" })).toEqual(["u_abc"]);
    expect(prioridadeDaEntrega({ tipo: "classificar", chave: "triagem-1" })).toBeUndefined();
  });
});

describe("a triagem de outro dia não volta", () => {
  it("a próxima tarefa é a do dia mais recente", async () => {
    const tarefas = tarefasEmMemoria();
    await tarefas.abrir({ projectId: "p1", editionDate: "2026-11-29", tipo: "classificar", chave: "triagem-1", instrucao: {}, material: {}, esquema: {} });
    await tarefas.abrir({ projectId: "p1", editionDate: "2026-12-02", tipo: "classificar", chave: "triagem-1", instrucao: {}, material: {}, esquema: {} });
    expect((await tarefas.proxima("p1"))?.editionDate).toBe("2026-12-02");
  });

  it("o fazer_o_dia encerra a triagem, o plano e a newsletter abandonados de dias anteriores, e só eles", async () => {
    const tarefas = tarefasEmMemoria();
    const abrir = (data: string, tipo: string, chave: string) => tarefas.abrir({ projectId: "p1", editionDate: data, tipo: tipo as never, chave, instrucao: {}, material: {}, esquema: {} });
    const velha = await abrir("2026-11-29", "classificar", "triagem-2");
    const nlVelha = await abrir("2026-11-27", "escrever_newsletter", "nl-x");
    const reel = await abrir("2026-11-26", "escrever_reel", "r1");
    const hoje = await abrir("2026-12-02", "classificar", "triagem-2");
    expect(await tarefas.cancelarAbandonadas("p1", "2026-12-02", TIPOS_DO_DIA_QUE_EXPIRAM, "dia que passou")).toBe(2);
    expect(velha.estado).toBe("cancelada");
    expect(nlVelha.estado).toBe("cancelada");
    expect(reel.estado).toBe("aberta");
    expect(hoje.estado).toBe("aberta");
  });
});

describe("o fazer_o_dia não esgota o tempo", () => {
  it("a abertura lenta responde 'andando' no prazo, continua, e a chamada seguinte recebe o resultado", async () => {
    vi.useFakeTimers();
    let abriu = 0;
    const abrir = () =>
      new Promise<never[]>((r) => {
        abriu += 1;
        setTimeout(() => r([]), 100);
      });
    const primeira = abrirComPrazo("p1:dia", abrir, 10);
    await vi.advanceTimersByTimeAsync(10);
    expect(await primeira).toBe("andando");
    const segunda = abrirComPrazo("p1:dia", abrir, 1_000);
    await vi.advanceTimersByTimeAsync(100);
    expect(await segunda).toEqual([]);
    expect(abriu).toBe(1);
    vi.useRealTimers();
  });

  it("o diretor devolve 'aguardar' enquanto a triagem está sendo montada", async () => {
    const { d } = deps({ abrirTriagem: () => new Promise(() => undefined), prazoDaTriagemMs: 5 });
    const passo = await proximoPassoDoDia(projeto, "2026-12-03", d);
    expect(passo.tipo).toBe("aguardar");
  });
});

describe("toda chamada que falha ou demora fica registrada", () => {
  const acesso = { projeto: { id: "p1" }, quem: "bruna" } as unknown as AcessoDoMcp;

  it("registra a recusa com o motivo, e não registra a chamada rápida que deu certo", async () => {
    const registros: unknown[] = [];
    const chamadas = {
      trocar_imagem: async () => ({ ok: false as const, status: 422, error: "não consegui guardar a imagem no Storage: public_assets: timeout" }),
      ver_fila: async () => ({ ok: true as const }),
    } as never;
    const backend = backendDireto(acesso, chamadas, async (_a, r) => void registros.push(r));
    await expect(backend("trocar_imagem", { aprovacao_id: "a1", resultado: { grande: true } })).rejects.toThrow();
    await backend("ver_fila", {});
    await new Promise((r) => setTimeout(r, 0));
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({ ferramenta: "trocar_imagem", status: 422, args: { aprovacao_id: "a1", resultado: "(entrega)" } });
    expect(CHAMADA_LENTA_MS).toBeLessThan(60_000);
  });
});

describe("matéria sem foto (16/12/2026, o quadro preto da Nscale)", () => {
  it("a matéria sem post também espera a foto, e avisa", async () => {
    for (const [status, abertas] of [["NO_VALID_IMAGE", 0], ["SELECTED", 1]] as const) {
      const iniciarArtigo = vi.fn(async () => ({ erro: "sem" }));
      const { d, planos } = deps({ foto: async () => ({ status }) as never, artigoGravado: async () => false, iniciarArtigo, newsletterGravada: async () => true });
      const plano = await planos.doDia("p1", DIA);
      await planos.atualizar(plano.id, { estado: "aprovado", etapa: "producao", itens: { ...PLANO_VAZIO, artigos: ["s1"] } });
      const passo = await proximoPassoDoDia(projeto, DIA, d);
      expect(iniciarArtigo).toHaveBeenCalledTimes(abertas);
      if (!abertas) expect(JSON.stringify(passo)).toContain("sem foto aprovada, então sem matéria");
    }
  });
});
