import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { dentroDoOrcamento } from "@/mcp/ferramentas";
import { LADO_DA_PREVIA, previaParaOClaude } from "./previa";

describe("prévia da foto para o Claude (09/12/2026)", () => {
  it("reduz a foto grande ao lado de 1280 px, em JPEG", async () => {
    const grande = await sharp({ create: { width: 5000, height: 3333, channels: 3, background: { r: 120, g: 80, b: 40 } } })
      .png()
      .toBuffer();
    const p = await previaParaOClaude(grande, "image/png");
    expect(p?.mime).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(p!.base64, "base64")).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(LADO_DA_PREVIA);
  });

  it("o caso de 09/12: oito fotos nunca passam do orçamento da resposta", () => {
    const foto = { mime: "image/jpeg", base64: "x".repeat(5_000_000) };
    const ficaram = dentroDoOrcamento(Array.from({ length: 8 }, () => foto));
    expect(ficaram.length).toBe(2);
    expect(ficaram.reduce((n, i) => n + i.base64.length, 0)).toBeLessThanOrEqual(10_000_000);
  });

  it("arquivo que não é imagem e é grande fica de fora", async () => {
    expect(await previaParaOClaude(Buffer.alloc(2_000_000), "image/jpeg")).toBeNull();
  });
});
