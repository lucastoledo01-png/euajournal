import { describe, expect, it } from "vitest";
import { tarefasEmMemoria } from "../tarefas-store";
import { conferirPerecidade, entregarPerecidade, horasDeValidade, instanteDoFato, instrucaoDaPerecidade, motivosDosVencidos, passarPelaPerecidade, type FatoDaPauta, type ItemDaPerecidade } from "./perecidade";
import { maisParecidos } from "./perecidade-store";

const fato = (fato_em: string, tipo: FatoDaPauta["tipo"] = "acontecimento", prova = "reinstates Jensen Huang as CEO"): FatoDaPauta => ({ fato: "a volta de Jensen Huang", fato_em, tipo, prova, fonte_url: "", leitor: { o_que_muda: "nada", efeito: "nenhum", trecho: "", nota: 2 } });
const jensen: ItemDaPerecidade = {
  id: "v1",
  titulo: "Trump Says Nvidia's Board Was Right to Bring Back Huang as CEO",
  resumo: "",
  publicadoEm: "2026-12-15T23:09:49Z",
  historico: [{ titulo: "Nvidia board reinstates Jensen Huang as CEO", publicadoEm: "2026-11-23T14:00:00Z" }],
  noPerfil: [{ titulo: "Ações da Nvidia sobem mais de 30% com a volta de Jensen Huang", publicadoEm: "2026-11-24T14:31:00Z" }],
};

describe("os casos reais de 16/12/2026", () => {
  const casos: Array<[string, string, boolean]> = [
    ["Reel do Jensen, volta de 23/11", "2026-11-23", true],
    ["GPT Astra, lançado na sexta 11/12", "2026-12-11", true],
    ["Gemini, iPhone, Oracle e Apple Watch, de segunda 14/12", "2026-12-14", true],
    ["Trump e as travas da IA, de 15/12", "2026-12-15", false],
    ["S&P 500, fechamento de 15/12", "2026-12-15", false],
  ];
  it.each(casos)("%s", (_n, dia, vencida) => {
    expect(motivosDosVencidos(["x"], new Map([["x", fato(dia)]]), "2026-12-16").length > 0).toBe(vencida);
  });
  it("fato de ontem não serve para o plano de amanhã", () => {
    expect(motivosDosVencidos(["x"], new Map([["x", fato("2026-12-15")]]), "2026-12-17")).toHaveLength(1);
  });
});

describe("a idade na hora de publicar", () => {
  it("usa a hora da matéria quando o fato é do mesmo dia em Brasília", () => {
    expect(instanteDoFato("2026-12-15", "2026-12-16T01:00:00Z")).toBe(Date.parse("2026-12-16T01:00:00Z"));
  });
  it("usa o fim do dia do fato quando a matéria é de outro dia", () => {
    expect(instanteDoFato("2026-11-23", jensen.publicadoEm)).toBe(Date.parse("2026-11-24T02:59:00Z"));
  });
  it("sem data revista, vale a da matéria; sem nenhuma, não se sabe", () => {
    expect(instanteDoFato(null, "2026-12-15T10:00:00Z")).toBe(Date.parse("2026-12-15T10:00:00Z"));
    expect(instanteDoFato(null, null)).toBeNull();
  });
  it("24 horas é o padrão, e valor torto não muda", () => {
    expect(horasDeValidade({})).toBe(24);
    expect(horasDeValidade({ settings: { perecidade: { horas: "x" } } })).toBe(24);
    expect(horasDeValidade({ settings: { perecidade: { horas: 36 } } })).toBe(36);
  });
});

describe("a tarefa", () => {
  const m = { data: "2026-12-16", origemId: "t", itens: [jensen] };
  it("mostra o que o perfil e o noticiário já tinham", () => {
    const { user } = instrucaoDaPerecidade(m);
    expect(user).toContain("2026-11-24 Ações da Nvidia");
    expect(user).toContain("2026-11-23 Nvidia board reinstates");
  });
  it("recusa id faltando, data futura e prova inventada; aceita a página lida", () => {
    expect(conferirPerecidade({ itens: {} }, m)).toHaveLength(1);
    expect(conferirPerecidade({ itens: { v1: fato("2026-12-17") } }, m)[0]).toContain("depois da publicação");
    expect(conferirPerecidade({ itens: { v1: fato("2026-11-23", "repercussao", "frase que não existe ali") } }, m)[0]).toContain("prova");
    expect(conferirPerecidade({ itens: { v1: { ...fato("2026-11-23", "repercussao", "frase lida na página"), fonte_url: "https://x.com/a" } } }, m)).toEqual([]);
  });

  it("abre a revisão, grava a data, e na volta o plano é recusado com o motivo", async () => {
    const tarefas = tarefasEmMemoria();
    const gravados = new Map<string, FatoDaPauta>();
    const deps = {
      tarefas,
      fatos: async (ids: string[]) => new Map(ids.filter((i) => gravados.has(i)).map((i) => [i, gravados.get(i)!])),
      itens: async () => [jensen],
      gravar: async (f: Record<string, FatoDaPauta>) => void Object.entries(f).forEach(([k, v]) => gravados.set(k, v)),
    };
    const origem = await tarefas.abrir({ projectId: "p", editionDate: "2026-12-16", tipo: "propor_plano", chave: "plano", instrucao: {}, material: {}, esquema: {} });
    const r = await passarPelaPerecidade({ id: "p" } as never, origem, "2026-12-16", ["v1", "v1"], deps);
    expect(r.tipo).toBe("revisar");
    const e = await entregarPerecidade((r as { tarefa: never }).tarefa, { itens: { v1: fato("2026-11-23", "repercussao") } }, "claude", deps);
    expect(e).toMatchObject({ desfecho: "revisto", origemId: origem.id });
    const volta = await passarPelaPerecidade({ id: "p" } as never, origem, "2026-12-16", ["v1"], deps);
    expect(volta).toMatchObject({ tipo: "vencidas" });
    expect((volta as { motivos: string[] }).motivos[0]).toContain("23/11/2026");
    expect((volta as { motivos: string[] }).motivos[1]).toContain("SEM RELEVÂNCIA");
  });
});

it("o histórico traz o título mais parecido, e não o mais antigo", () => {
  const ruido = Array.from({ length: 30 }, (_, i) => ({ titulo: `Nvidia shares day ${i}`, publicadoEm: `2026-11-${String(16 + (i % 6)).padStart(2, "0")}T00:00:00Z` }));
  expect(maisParecidos(jensen.titulo, [...ruido, ...jensen.historico], 3).map((t) => t.titulo)).toContain("Nvidia board reinstates Jensen Huang as CEO");
});
