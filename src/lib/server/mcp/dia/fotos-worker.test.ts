import { describe, expect, it } from "vitest";
import { candidatasDaFoto } from "./fotos";
import type { AssetVisual, ResultadoVisual } from "@/lib/server/visual/tipos";

const pauta = { storyId: "s1", titulo: "Fed corta juros", resumo: "", categoria: "economia", atores: [] } as never;
const cena = {} as never;

function asset(url: string): AssetVisual {
  return { imageUrl: url, source: "commons", attribution: "x" } as unknown as AssetVisual;
}

const resolverQueAnota = (async (_p: unknown, o: { conferenciaVisual: (a: AssetVisual, c: { papel?: string }) => Promise<unknown> }) => {
  await o.conferenciaVisual(asset("https://commons/a.jpg"), { papel: "assunto" });
  return {} as ResultadoVisual;
}) as never;

describe("candidatasDaFoto com o Acervo Worker", () => {
  it("põe a foto do worker como primeira candidata", async () => {
    const worker = (async () => ({ asset: asset("https://site/api/acervo-worker/imagem/0123456789abcdef") }) as ResultadoVisual) as never;
    const lista = await candidatasDaFoto(pauta, cena, {} as never, resolverQueAnota, worker);
    expect(lista.map((c) => c.imageUrl)).toEqual([
      "https://site/api/acervo-worker/imagem/0123456789abcdef",
      "https://commons/a.jpg",
    ]);
    expect(lista[0].papel).toBe("acervo_worker");
  });

  it("sem worker (licença false ou falha) a lista é a de antes", async () => {
    const nulo = (async () => null) as never;
    const falha = (async () => { throw new Error("rede"); }) as never;
    for (const w of [nulo, falha]) {
      const lista = await candidatasDaFoto(pauta, cena, {} as never, resolverQueAnota, w);
      expect(lista.map((c) => c.imageUrl)).toEqual(["https://commons/a.jpg"]);
    }
  });
});
