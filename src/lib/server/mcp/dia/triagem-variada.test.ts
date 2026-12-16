import { describe, expect, it } from "vitest";
import type { Project } from "@/lib/server/projects";
import { tarefasEmMemoria } from "../tarefas-store";
import { abrirTriagem, FATIA_DA_FONTE_PRIORITARIA, preFiltrar, TETO_DA_TRIAGEM, type Coletada } from "./triagem";

const AGORA = Date.parse("2026-12-16T11:30:00Z");
const noticia = (dominio: string, i: number): Coletada =>
  ({
    storyId: `${dominio}-${i}`,
    title: `Notícia ${dominio.replace(/\W/g, "")} número ${i} assunto${i}${dominio.length}`,
    summary: "",
    url: `https://${dominio}/${i}`,
    sourceDomain: dominio,
    publishedAt: new Date(AGORA - (i + 1) * 60_000).toISOString(),
  }) as unknown as Coletada;
const leva = (dominio: string, n: number) => Array.from({ length: n }, (_, i) => noticia(dominio, i));

describe("a triagem não é de uma fonte só (16/12/2026)", () => {
  it("o dia real: 300 da Bloomberg e 60 fontes com 8 cada deixam a Bloomberg com um quarto das vagas", () => {
    const outras = Array.from({ length: 60 }, (_, f) => leva(`fonte${f}.com`, 8)).flat();
    const r = preFiltrar([...leva("bloomberg.com", 300), ...outras], new Set(), {
      agoraMs: AGORA,
      prioritaria: (d) => (d === "bloomberg.com" ? 2 : 0),
    });
    expect(r).toHaveLength(TETO_DA_TRIAGEM);
    expect(r.filter((c) => c.sourceDomain === "bloomberg.com")).toHaveLength(TETO_DA_TRIAGEM * FATIA_DA_FONTE_PRIORITARIA);
    expect(new Set(r.map((c) => c.sourceDomain)).size).toBe(61);
  });

  it("o Google Notícias, com um site por resultado, não toma a vaga das fontes diretas", () => {
    const google = Array.from({ length: 300 }, (_, i) => ({ ...noticia(`site${i}.com`, 0), url: `https://news.google.com/rss/articles/${i}`, title: `Busca ${i} palavra${i}` }));
    const diretas = Array.from({ length: 60 }, (_, f) => leva(`fonte${f}.com`, 3)).flat();
    const r = preFiltrar([...google, ...diretas, ...leva("bloomberg.com", 100)], new Set(), { agoraMs: AGORA, prioritaria: (d) => (d === "bloomberg.com" ? 2 : 0) });
    expect(r.filter((c) => c.url.includes("news.google."))).toHaveLength(20);
    expect(new Set(r.filter((c) => /^fonte/.test(c.sourceDomain ?? "")).map((c) => c.sourceDomain)).size).toBe(60);
  });

  it("sem as outras fontes, a prioritária completa as vagas", () => {
    const r = preFiltrar(leva("bloomberg.com", 300), new Set(), { agoraMs: AGORA, prioritaria: () => 2 });
    expect(r).toHaveLength(TETO_DA_TRIAGEM);
  });
});

describe("a triagem cancelada não volta no lugar da nova (16/12/2026)", () => {
  it("abre tarefa nova, aberta e com o material de hoje", async () => {
    const tarefas = tarefasEmMemoria();
    const projeto = { id: "p1", settings: {} } as unknown as Project;
    const deps = { tarefas, candidatos: {} as never, comInstrucoes: async <T,>(_: Project, fn: () => Promise<T>) => fn() };
    const [velha] = await abrirTriagem(projeto, "2026-12-16", [noticia("ontem.com", 1)], deps);
    (await tarefas.porId(velha.id))!.estado = "cancelada";
    const [nova] = await abrirTriagem(projeto, "2026-12-16", [noticia("hoje.com", 1)], deps);
    expect(nova.id).not.toBe(velha.id);
    expect(nova.estado).toBe("aberta");
    expect(JSON.stringify(nova.material)).toContain("hoje.com");
    const [denovo] = await abrirTriagem(projeto, "2026-12-16", [noticia("hoje.com", 1)], deps);
    expect(denovo.id).toBe(nova.id);
  });
});
