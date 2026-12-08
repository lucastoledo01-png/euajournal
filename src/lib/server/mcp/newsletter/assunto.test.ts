import { describe, expect, it } from "vitest";
import { tarefasEmMemoria } from "../tarefas-store";
import { assuntoPeloAvaliador, candidatasDoAssunto, escolherPelaNota, problemaDaAvaliacaoDoAssunto, type AvaliacaoDoAssunto } from "./assunto";
import { montarCalibracaoDoAssunto } from "./calibracao-do-assunto";

/*
 * O agente do assunto da newsletter (08/12/2026): um avaliador separado
 * escolhe entre as opções da forma da vez, calibrado pelas aberturas do
 * Listmonk. O rodízio das formas continua sendo do código.
 */

const EDICAO = {
  subject: "flávio nos eua",
  subject_options: ["flávio nos eua", "o que flávio disse em mar-a-lago", "lula & trump", "trump fala de flávio"],
  subject_option_forms: ["cena", "pergunta", "nomes", "cena"],
  subject_form: "cena",
  headline: "Flávio Bolsonaro discursa na casa de Trump",
  stories: [{ title: "Flávio Bolsonaro discursa na casa de Trump" }],
};

const nota = (indice: number, fiel: boolean, n: number) => ({ indice, fiel, abertura: n, clareza: n, publico: n, motivo: "" });

describe("o que concorre", () => {
  it("só as opções da forma da vez, em ordem alfabética", () => {
    expect(candidatasDoAssunto(EDICAO)).toEqual(["flávio nos eua", "trump fala de flávio"]);
  });

  it("sem forma gravada, todas as válidas", () => {
    expect(candidatasDoAssunto({ ...EDICAO, subject_form: null })).toHaveLength(4);
  });
});

describe("a escolha", () => {
  const candidatas = ["a", "b", "c"];
  it("a maior nota fiel vence; a infiel nunca", () => {
    const av: AvaliacaoDoAssunto = { notas: [nota(0, false, 10), nota(1, true, 5), nota(2, true, 8)] };
    expect(escolherPelaNota(candidatas, "b", av)).toBe("c");
  });

  it("no empate, fica o da redação", () => {
    const av: AvaliacaoDoAssunto = { notas: [nota(0, true, 7), nota(1, true, 7), nota(2, true, 6)] };
    expect(escolherPelaNota(candidatas, "b", av)).toBe("b");
  });
});

describe("o laço com o Claude", () => {
  it("abre a avaliação, e depois da entrega devolve o assunto escolhido", async () => {
    const tarefas = tarefasEmMemoria();
    const deps = { tarefas, calibracao: async () => null };
    const primeiro = await assuntoPeloAvaliador("p1", "2026-12-09", EDICAO, {}, await tarefas.doDia("p1", "2026-12-09"), deps);
    if (!("tarefa" in primeiro)) throw new Error("esperava a tarefa");
    expect((primeiro.tarefa.instrucao as { user: string }).user).not.toMatch(/redação escolheu/);
    expect(problemaDaAvaliacaoDoAssunto(primeiro.tarefa, { notas: [nota(0, true, 5)] })).toMatch(/faltou nota/);
    await tarefas.entregar(primeiro.tarefa.id, { notas: [nota(0, true, 5), nota(1, true, 9)] }, "t");
    const depois = await assuntoPeloAvaliador("p1", "2026-12-09", EDICAO, {}, await tarefas.doDia("p1", "2026-12-09"), deps);
    expect(depois).toEqual({ assunto: "trump fala de flávio" });
  });

  it("sem a calibração nas deps, ou com uma opção só, fica o da redação sem tarefa", async () => {
    const tarefas = tarefasEmMemoria();
    expect(await assuntoPeloAvaliador("p1", "2026-12-09", EDICAO, {}, [], { tarefas })).toEqual({ assunto: "flávio nos eua" });
    expect(
      await assuntoPeloAvaliador("p1", "2026-12-09", { ...EDICAO, subject_options: ["flávio nos eua"] }, {}, [], { tarefas, calibracao: async () => null }),
    ).toEqual({ assunto: "flávio nos eua" });
  });
});

describe("a calibração pelas aberturas", () => {
  const agora = Date.parse("2026-12-08T12:00:00Z");
  const campanha = (subject: string, views: number, sent = 100, dias = 5, status = "finished") => ({
    subject,
    views,
    sent,
    status,
    created_at: new Date(agora - dias * 86_400_000).toISOString(),
  });

  it("ordena pela taxa e ignora teste, rascunho e campanha velha", () => {
    const c = montarCalibracaoDoAssunto(
      [campanha("a", 50), campanha("b", 10), campanha("c", 30), campanha("d", 20), campanha("teste", 9, 3), campanha("rascunho", 99, 100, 5, "draft"), campanha("velha", 99, 100, 90)],
      agora,
    )!;
    expect(c.melhores[0]).toEqual({ assunto: "a", abertura: 0.5 });
    expect(c.piores[0].assunto).toBe("b");
    expect([...c.melhores, ...c.piores].some((x) => ["teste", "rascunho", "velha"].includes(x.assunto))).toBe(false);
  });

  it("com poucas campanhas, não há calibração", () => {
    expect(montarCalibracaoDoAssunto([campanha("a", 1)], agora)).toBeNull();
  });
});
