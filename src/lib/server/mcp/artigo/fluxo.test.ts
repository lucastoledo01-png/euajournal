import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/server/projects";
import { entregarTarefaDoArtigo, TETO_DO_TITULO_SEO, type DepsDoArtigo } from "./fluxo";

describe("o título de busca da matéria do Claude", () => {
  it("volta para reparo quando passa de 60, antes de o esquema aparar no meio da frase", async () => {
    const pedirReparo = vi.fn(async () => ({ id: "t2" }));
    const entregar = vi.fn();
    const deps = { tarefas: { pedirReparo, entregar } } as unknown as DepsDoArtigo;
    const tarefa = { id: "t1", tipo: "escrever_artigo", material: { storyId: "s1" } } as never;
    const titulo = "GTA 6 sai em 19 de novembro de 2026 e Take-Two prevê até US$ 3,5 bilhões no trimestre";
    expect(titulo.length).toBeGreaterThan(TETO_DO_TITULO_SEO);

    const r = await entregarTarefaDoArtigo({} as Project, tarefa, { titulo_seo: titulo }, "claude", deps);

    expect(r.desfecho).toBe("reparar");
    expect(entregar).not.toHaveBeenCalled();
    expect((r as { motivos: string[] }).motivos[0]).toMatch(/titulo_seo" tem \d+ caracteres; o teto é 60/);
  });

  it("pergunta uma vez pelo país de enchimento no título, e aceita a segunda entrega", async () => {
    const pedirReparo = vi.fn(async () => ({ id: "t1" }));
    const entregar = vi.fn(async () => { throw new Error("chegou à entrega"); });
    const deps = { tarefas: { pedirReparo, entregar } } as unknown as DepsDoArtigo;
    const artigo = {
      titulo: "Amazon leva entrega de mercado a mais de 300 cidades dos EUA",
      titulo_seo: "Amazon entrega em 30 minutos em 300 cidades dos EUA",
      descricao_seo: "A entrega em 30 minutos da Amazon chega a mais de 300 cidades em 18 estados.",
      abertura: ["A Amazon ampliou a entrega."],
      secoes: [{ intertitulo: "O que muda?", paragrafos: ["A entrega chega a 300 cidades."] }],
    };
    const tarefa = { id: "t1", tipo: "escrever_artigo", material: { storyId: "s1" }, instrucao: {} };
    const r = await entregarTarefaDoArtigo({} as Project, tarefa as never, artigo, "claude", deps);
    expect(r.desfecho).toBe("reparar");
    expect((pedirReparo.mock.calls[0] as unknown[])[4]).toMatchObject({ paisConferido: true });
    await expect(
      entregarTarefaDoArtigo({} as Project, { ...tarefa, instrucao: { paisConferido: true } } as never, artigo, "claude", deps),
    ).rejects.toThrow("chegou à entrega");
  });
});
