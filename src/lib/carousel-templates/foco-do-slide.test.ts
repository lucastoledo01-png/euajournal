import { describe, expect, it } from "vitest";
import { SLIDE_VARIANTS } from "./variants";

describe("o recorte do slide pelo rosto (04/12/2026)", () => {
  it("o miolo da notícia põe o ponto do rosto no recorte, e sem foco fica o centro", () => {
    const v = Object.values(SLIDE_VARIANTS).map((g) => g.miolo_noticia).find(Boolean);
    const base = { type: "content", variant: "miolo_noticia", title: "", body: "Texto do slide.", bg_image_url: "https://x/f.jpg" } as never;
    const com = v!.render({ ...(base as object), bg_focus: { x: 0.4, y: 0.25 } } as never).body;
    expect(com).toContain("background-position:40% 25%");
    expect(v!.render(base).body).not.toContain("background-position");
  });

  it("a capa do jornal também, senão mover o recorte devolve a mesma arte (16/12/2026)", () => {
    const capas = Object.values(SLIDE_VARIANTS).flatMap((g) => Object.entries(g)).filter(([nome]) => /jornal/.test(nome));
    expect(capas.length).toBeGreaterThan(0);
    const base = { type: "cover", title: "Manchete da capa", body: "", bg_image_url: "https://x/f.jpg" };
    const ctx = { index: 0, total: 5 } as never;
    const comFoto = capas.filter(([, v]) => v.render(base as never, ctx).body.includes("https://x/f.jpg"));
    expect(comFoto.length).toBeGreaterThan(0);
    for (const [, v] of comFoto) expect(v.render({ ...base, bg_focus: { x: 0.4, y: 0.25 } } as never, ctx).body).toContain("background-position:40% 25%");
  });
});
