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

describe("Câmara e Senado logo depois do banco (07/12/2026)", () => {
  it("a foto de banco oficial passa na frente do Commons e não fica fora das oito", async () => {
    const muitas = (async (_p: unknown, o: { conferenciaVisual: (a: AssetVisual, c: { papel?: string }) => Promise<unknown> }) => {
      for (let i = 0; i < 9; i++) await o.conferenciaVisual(asset(`https://commons/${i}.jpg`), { papel: "assunto" });
      await o.conferenciaVisual({ imageUrl: "https://camara/caiado.jpg", source: "banco_oficial", attribution: "y" } as unknown as AssetVisual, { papel: "assunto" });
      return {} as ResultadoVisual;
    }) as never;
    const worker = (async () => ({ asset: asset("https://site/api/acervo-worker/imagem/0123456789abcdef") }) as ResultadoVisual) as never;
    const lista = await candidatasDaFoto(pauta, cena, {} as never, muitas, worker);
    expect(lista).toHaveLength(8);
    expect(lista[0].papel).toBe("acervo_worker");
    expect(lista[1].imageUrl).toBe("https://camara/caiado.jpg");
    expect(lista[2].imageUrl).toBe("https://commons/0.jpg");
  });
});

describe("o id da foto do acervo (w:)", () => {
  it("volta como asset com o crédito da agência, e id adulterado é recusado", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://euajournal.com";
    process.env.CRON_SECRET = process.env.CRON_SECRET || "segredo-de-teste";
    const { idDoWorker, assetDoId } = await import("../imagem");
    const id = idDoWorker(
      { hash_url: "0123456789abcdef", url_materia: "https://www.reuters.com/x", credito: "REUTERS/Fulano", largura: 4000, altura: 3000, pauta: "Jensen Huang", data_coleta: "2026-12-03" },
      "Jensen Huang",
    );
    const lido = assetDoId(id);
    expect(lido).toMatchObject({ tipo: "banco", asset: { imageUrl: "https://euajournal.com/api/acervo-worker/imagem/0123456789abcdef", attribution: "REUTERS/Fulano", source: "acervo_worker" } });
    expect(assetDoId(id.slice(0, -2) + "xx")).toBeNull();
  });
});
