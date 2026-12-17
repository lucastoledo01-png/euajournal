import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { cabeNaTelaCheia, medirFoto, motivoDoTamanho, recorteNaTelaCheia } from "./foto-do-carrossel";

const jpeg = (width: number, height: number, orientation?: number) => {
  const s = sharp({ create: { width, height, channels: 3, background: "#456" } }).jpeg();
  return (orientation ? s.withMetadata({ orientation }) : s).toBuffer();
};

describe("a foto em tela cheia do carrossel", () => {
  it("o recorte precisa de 1080x1350 sem ampliar: 2025x1350 passa, um pixel a menos não", () => {
    expect(recorteNaTelaCheia({ largura: 2025, altura: 1350 })).toEqual({ largura: 1080, altura: 1350 });
    expect(motivoDoTamanho({ largura: 2025, altura: 1350 })).toBeNull();
    expect(motivoDoTamanho({ largura: 2024, altura: 1349 })).toMatch(/2024x1349/);
    expect(motivoDoTamanho({ largura: 1000, altura: 560 })).toMatch(/448x560/);
    expect(cabeNaTelaCheia({ largura: 1079, altura: 4000 })).toBe(false);
    expect(motivoDoTamanho(null)).toMatch(/não consegui medir/);
  });

  it("mede o arquivo na posição em que aparece: a rotação do EXIF conta", async () => {
    const arquivo = await jpeg(1500, 1200, 6);
    const fetcher = (async () => new Response(new Uint8Array(arquivo))) as unknown as typeof fetch;
    expect(await medirFoto("https://x.test/girada.jpg", fetcher)).toEqual({ largura: 1200, altura: 1500 });
  });

  it("falha ao medir não fica guardada", async () => {
    let fora = true;
    const arquivo = await jpeg(1200, 1500);
    const fetcher = (async () => (fora ? new Response("", { status: 503 }) : new Response(new Uint8Array(arquivo)))) as unknown as typeof fetch;
    expect(await medirFoto("https://x.test/a.jpg", fetcher, 1)).toBeNull();
    fora = false;
    expect(await medirFoto("https://x.test/a.jpg", fetcher, 1)).toEqual({ largura: 1200, altura: 1500 });
  });
});
