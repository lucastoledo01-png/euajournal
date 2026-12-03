import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { registrarConsultasDoPlano } from "./pautas";

/** Só o que `pautasComTermo` lê: news_candidates filtrado por story_id. */
function clienteCom(linhas: Array<{ story_id: string; title: string; actors: string[] }>, erro: string | null = null): SupabaseClient {
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    in: (_c: string, ids: string[]) =>
      Promise.resolve(erro ? { data: null, error: { message: erro } } : { data: linhas.filter((l) => ids.includes(l.story_id)), error: null }),
  };
  return { from: () => consulta } as unknown as SupabaseClient;
}

describe("o plano aprovado vira termos no queries.txt", () => {
  it("cada pauta do plano (posts, extras, matérias, newsletter) entra uma vez", async () => {
    const pasta = await mkdtemp(path.join(tmpdir(), "acervo-"));
    const client = clienteCom([
      { story_id: "huang", title: "CEO da Nvidia depõe", actors: ["Jensen Huang", "Nvidia"] },
      { story_id: "natal", title: "Natal na Casa Branca", actors: [] },
    ]);
    const r = await registrarConsultasDoPlano(
      client,
      "p",
      { posts: ["huang"], extras: ["natal"], newsletter: ["huang"], cenas: { natal: { consulta: "White House Christmas decorations", objeto: "" } } },
      { ACERVO_PATH: pasta },
    );
    expect(r).toMatchObject({ ok: true, acrescentados: ["Jensen Huang Nvidia", "White House Christmas decorations"] });
    expect(await readFile(path.join(pasta, "queries.txt"), "utf8")).toBe("Jensen Huang Nvidia\nWhite House Christmas decorations\n");
  });

  it("falha do banco não derruba a aprovação: devolve o motivo", async () => {
    const pasta = await mkdtemp(path.join(tmpdir(), "acervo-"));
    const r = await registrarConsultasDoPlano(clienteCom([], "Gateway Timeout"), "p", { posts: ["x"] }, { ACERVO_PATH: pasta });
    expect(r).toEqual({ ok: false, motivo: "as pautas do plano não puderam ser lidas: Gateway Timeout" });
  });

  it("sem ACERVO_PATH não lê o banco nem escreve", async () => {
    const r = await registrarConsultasDoPlano(clienteCom([], "não devia ler"), "p", { posts: ["x"] }, {});
    expect(r).toEqual({ ok: false, motivo: "ACERVO_PATH não configurado" });
  });
});
