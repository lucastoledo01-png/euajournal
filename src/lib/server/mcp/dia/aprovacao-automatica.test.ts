import { describe, expect, it, vi } from "vitest";
import { enfileirar, type AdaptadorDePecas, type DepsDaFila, type ProjetoDaFila } from "@/lib/server/aprovacao/fila";
import { criarFilaEmMemoria } from "@/lib/server/aprovacao/fila-memoria";
import { aprovarPelosRevisores, avisoRetem, faltaNaArte, faltaNoReel } from "./aprovacao-automatica";

const AGORA = Date.parse("2026-12-18T08:00:00Z");
const projeto = (aprovacao: Record<string, unknown>): ProjetoDaFila => ({
  id: "p1",
  timezone: "America/Sao_Paulo",
  settings: { motor: "claude_mcp", capacidades: { aprovacao: "enforce" }, aprovacao },
});
const LIGADO = { post: "automatico", automatico_desde: "2026-12-18T00:00:00Z" };

function mundo() {
  const pecas = {
    ler: async () => ({ hashAtual: "h", texto: "t", titulo: "t", material: [], keyword: null }),
    despachar: vi.fn(async () => ({ ok: true, detalhe: "" })),
  } as unknown as AdaptadorDePecas;
  const alertar = vi.fn(async () => undefined);
  const deps: DepsDaFila = { store: criarFilaEmMemoria(() => AGORA), pecas, alertar, agora: () => AGORA };
  const por = (p: ProjetoDaFila, avisos: Array<{ codigo: string; detalhe: string }> = []) =>
    enfileirar(p, { ramo: "post", pecaId: "x", hash: "h", publicarEm: "2026-12-18T11:00:00Z", avisos, resumo: { titulo: "Post" } }, deps);
  const estado = async () => (await deps.store.porPeca("p1", "post", "x"))!.estado;
  return { deps, alertar, por, estado };
}

describe("aprovação automática no motor Claude (17/12/2026)", () => {
  it("a entrada na fila não aprova; a prova dos revisores aprova", async () => {
    const m = mundo();
    await m.por(projeto(LIGADO));
    expect(await m.estado()).toBe("aguardando");
    await aprovarPelosRevisores(projeto(LIGADO), m.deps, async () => "a revisão de arte está aberta");
    expect(await m.estado()).toBe("aguardando");
    expect(m.alertar).not.toHaveBeenCalled();
    await aprovarPelosRevisores(projeto(LIGADO), m.deps, async () => null);
    expect(await m.estado()).toBe("aprovada");
  });

  it("aviso não segura mais: licença pendente e notícia velha saem com a prova (21/12/2026)", async () => {
    for (const codigo of ["LICENCA_PENDENTE", "NOTICIA_VELHA"]) {
      const m = mundo();
      await m.por(projeto(LIGADO), [{ codigo, detalhe: "x" }]);
      await aprovarPelosRevisores(projeto(LIGADO), m.deps, async () => null);
      expect(await m.estado()).toBe("aprovada");
      expect(m.alertar).not.toHaveBeenCalled();
    }
  });

  it("arte reprovada três vezes sai sem a prova do revisor", async () => {
    const m = mundo();
    await m.por(projeto(LIGADO), [{ codigo: "REVISAO_DA_ARTE", detalhe: "terceira reprovação" }]);
    await aprovarPelosRevisores(projeto(LIGADO), m.deps, async () => "o revisor de arte reprovou");
    expect(await m.estado()).toBe("aprovada");
  });

  it("sem aviso de arte, a reprovação do revisor continua segurando", async () => {
    const m = mundo();
    await m.por(projeto(LIGADO), [{ codigo: "LICENCA_PENDENTE", detalhe: "x" }]);
    await aprovarPelosRevisores(projeto(LIGADO), m.deps, async () => "o revisor de arte reprovou");
    expect(await m.estado()).toBe("aguardando");
  });

  it("não toca peça anterior à data, nem com a data ausente, nem ramo manual", async () => {
    for (const c of [{ ...LIGADO, automatico_desde: "2026-12-18T09:00:00Z" }, { post: "automatico" }, { ...LIGADO, post: "manual" }]) {
      const m = mundo();
      await m.por(projeto(c));
      await aprovarPelosRevisores(projeto(c), m.deps, async () => null);
      expect(await m.estado()).toBe("aguardando");
    }
  });

  it("só retém o aviso que pede o dono (os reais da matéria de 17/12)", () => {
    const ramo = (detalhe: string) => avisoRetem({ codigo: "AVISO_DO_RAMO", detalhe }, "artigo");
    expect(ramo('nome não conferido: "Foram"')).toBe(false);
    expect(ramo("APAGADO pergunta.1: resposta fora do corpo: só 55% das palavras da resposta estão no corpo")).toBe(false);
    expect(ramo('ASSUNTO DESCARTADO "Labor Department": fora da lista')).toBe(false);
    expect(ramo('nome não conferido: "John Smith"')).toBe(true);
    expect(ramo("auditoria de conclusões não rodou")).toBe(true);
    for (const codigo of ["LICENCA_PENDENTE", "NOTICIA_VELHA", "REVISAO_DA_ARTE", "REJECT_EDITORIAL_QA"]) {
      expect(avisoRetem({ codigo, detalhe: "x" }, "post")).toBe(true);
    }
  });

  it("leitura que falha não aprova", async () => {
    const m = mundo();
    await m.por(projeto(LIGADO));
    await aprovarPelosRevisores(projeto(LIGADO), m.deps, async () => {
      throw new Error("banco fora");
    });
    expect(await m.estado()).toBe("aguardando");
  });

  it("a prova da arte é desta versão, e a do Reel é sem falha", () => {
    const aprovada = { aprovada: true, problemas: [], acao: "ok" };
    const t = (resultado: unknown, estado = "entregue") => ({ estado, material: { versao: "v1" }, resultado });
    expect(faltaNaArte(t(aprovada), "v1")).toBeNull();
    expect(faltaNaArte(t(aprovada), "v2")).toContain("mudou");
    expect(faltaNaArte(t({ ...aprovada, aprovada: false }), "v1")).toContain("reprovou");
    expect(faltaNaArte(t(aprovada, "aberta"), "v1")).toContain("aberta");
    expect(faltaNaArte(null, "v1")).toContain("não olhou");
    expect(faltaNoReel(t({ falhas: [] }))).toBeNull();
    expect(faltaNoReel(t({ falhas: ["x"] }))).toContain("reprovou");
    expect(faltaNoReel(t({}))).toContain("reprovou");
  });
});
