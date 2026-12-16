import { describe, expect, it } from "vitest";
import { trocarCapaComSlide } from "../imagem";
import { conferirPerecidade, instrucaoDaPerecidade } from "./perecidade";
import { comSelecaoDoClaude } from "./refacao";
import { fatiaDeVidaNosEua, motivosDaCotaDeVida, motivosDaRelevancia, type LeituraDoLeitor } from "./relevancia";

const l = (efeito: LeituraDoLeitor["efeito"], nota: number): LeituraDoLeitor => ({ o_que_muda: "x", efeito, trecho: "y", nota });

describe("o revisor de relevância", () => {
  it("barra o que não muda nada e o que o leitor acha tanto faz", () => {
    const m = motivosDaRelevancia(["ea", "amazon", "morno"], new Map([["ea", l("nenhum", 8)], ["amazon", l("vida_nos_eua", 8)], ["morno", l("dinheiro", 4)]]));
    expect(m).toHaveLength(2);
    expect(m[0]).toContain("ea");
    expect(m[1]).toContain("morno");
  });
  it("a conversa de massa tem teto de 2, e fica a de nota maior", () => {
    const m = motivosDaRelevancia(["a", "b", "c"], new Map([["a", l("conversa_de_massa", 6)], ["b", l("conversa_de_massa", 9)], ["c", l("conversa_de_massa", 8)]]));
    expect(m).toHaveLength(1);
    expect(m[0]).toContain("CONVERSA DEMAIS: a");
  });
  it("o efeito tem de ter trecho da própria pauta", () => {
    const item = { id: "ea", titulo: "Saudi fund puts EA under new media group", resumo: "", publicadoEm: null, historico: [], noPerfil: [] };
    const m = { data: "2026-12-17", origemId: "t", itens: [item] };
    const base = { fato: "fundo reorganiza a EA", fato_em: "2026-12-16", tipo: "acontecimento" as const, prova: "Saudi fund puts EA", fonte_url: "" };
    expect(conferirPerecidade({ itens: { ea: { ...base, leitor: { o_que_muda: "jogos mais caros", efeito: "dinheiro", trecho: "jogos mais caros", nota: 8 } } } }, m)[0]).toContain("leitor.trecho");
    expect(conferirPerecidade({ itens: { ea: { ...base, leitor: { o_que_muda: "nada", efeito: "nenhum", trecho: "", nota: 2 } } } }, m)).toEqual([]);
    expect(instrucaoDaPerecidade({ ...m, antiexemplos: "ANTI" }).user).toContain("ANTI");
  });
});

describe("a capa com as duas pessoas (MacKenzie Scott e Jeff Bezos)", () => {
  const cj = { visual: { imageUrl: "https://x/ela.jpg", attribution: "Getty", foco: { x: 0.2, y: 0.3 } }, carrossel: { fotos: [{ imageUrl: "https://x/a.jpg" }, { imageUrl: "https://x/casal.jpg", foco: { x: 0.5, y: 0.3 } }] } };
  it("a foto do slide vai para a capa com o foco dela, e a capa velha ocupa o slide", () => {
    const r = trocarCapaComSlide(cj, "https://x/casal.jpg")!;
    expect(r.foco).toEqual({ x: 0.5, y: 0.3 });
    expect(r.fotos[1]).toEqual({ imageUrl: "https://x/ela.jpg", attribution: "Getty", foco: { x: 0.2, y: 0.3 } });
    expect(r.fotos[0]).toEqual({ imageUrl: "https://x/a.jpg" });
  });
  it("foto de fora não mexe nos slides", () => expect(trocarCapaComSlide(cj, "https://x/nova.jpg")).toBeNull());
});

it("a pauta reprovada no motor Claude sai sem substituta da esteira; no outro motor, nada muda", async () => {
  const original = async () => ({ ok: true as const, detalhe: "da esteira" });
  const ctx = { aprovacao: { projectId: "p" } } as never;
  const g = (claude: boolean) => comSelecaoDoClaude({ post: { selecao: original } }, async () => claude).post!.selecao!(ctx);
  expect(await g(true)).toMatchObject({ ok: true, semSubstituta: expect.stringContaining("complementar") });
  expect(await g(false)).toMatchObject({ detalhe: "da esteira" });
});

describe("a cota de vida nos EUA (16/12/2026)", () => {
  const leituras = new Map([["h1b", l("imigracao", 8)], ["salario", l("trabalho", 7)], ["musk", l("conversa_de_massa", 7)], ["gemini", l("produto_que_usa", 7)]]);
  it("devolve o plano abaixo da metade, e aceita com a metade ou com o motivo", () => {
    expect(motivosDaCotaDeVida({ ids: ["h1b", "musk", "gemini"], fatia: 0.5 }, leituras)[0]).toContain("1 de 3");
    expect(motivosDaCotaDeVida({ ids: ["h1b", "salario", "musk", "gemini"], fatia: 0.5 }, leituras)).toEqual([]);
    expect(motivosDaCotaDeVida({ ids: ["musk"], fatia: 0.5, justificativa: "nenhuma pauta de trabalho ou de regra nova hoje" }, leituras)).toEqual([]);
  });
  it("sem a fatia no projeto não há cota", () => {
    expect(fatiaDeVidaNosEua({})).toBe(0);
    expect(fatiaDeVidaNosEua({ linha: { fatia_vida_nos_eua: 0.5 } })).toBe(0.5);
    expect(motivosDaCotaDeVida({ ids: ["musk"], fatia: 0 }, leituras)).toEqual([]);
    expect(motivosDaCotaDeVida(undefined, leituras)).toEqual([]);
  });
});
