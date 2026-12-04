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
});
