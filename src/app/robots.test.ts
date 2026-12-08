import { describe, expect, it } from "vitest";
import robots, { IMAGENS_NO_RASTREIO, ROBOS_DE_BUSCA_DE_IA, ROBOS_DE_TREINO_DE_IA } from "./robots";

describe("robots.txt", () => {
  const regras = robots().rules;
  const lista = Array.isArray(regras) ? regras : [regras];

  it.each([...ROBOS_DE_BUSCA_DE_IA, ...ROBOS_DE_TREINO_DE_IA])("%s está liberado no site, por decisão de 05/10/2026", (robo) => {
    const grupo = lista.find((r) => (Array.isArray(r.userAgent) ? r.userAgent : [r.userAgent]).includes(robo));
    expect(grupo?.allow).toContain("/");
  });

  it("nenhum grupo deixa o painel ou a API no rastreio", () => {
    for (const r of lista) expect(r.disallow).toEqual(expect.arrayContaining(["/admin", "/api/"]));
  });

  it("08/12: as rotas que servem a foto da matéria ficam no rastreio, em todo grupo", () => {
    for (const r of lista) {
      for (const caminho of ["/api/acervo-worker/imagem/", "/api/visual/"]) expect(r.allow).toContain(caminho);
    }
    expect(IMAGENS_NO_RASTREIO).not.toContain("/api/");
  });
});
