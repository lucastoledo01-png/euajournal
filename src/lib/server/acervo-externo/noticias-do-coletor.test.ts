import { describe, expect, it } from "vitest";
import { lerNoticiasDoColetor, textoGuardadoPeloColetor } from "./noticias-do-coletor";

const agora = new Date("2026-12-07T15:00:00Z");
const base = {
  url: "https://www.reuters.com/world/us/fed-holds-rates-2026-12-07/?utm=x",
  title: "Fed holds rates steady as inflation cools",
  summary: "The Federal Reserve kept rates unchanged.",
  published_at: "2026-12-07T12:00:00Z",
  texto: "Corpo da matéria.",
};

describe("lerNoticiasDoColetor", () => {
  it("grava a matéria da Reuters com o texto e sem a consulta da URL", () => {
    const { linhas, recusadas } = lerNoticiasDoColetor([base], agora);
    expect(recusadas).toEqual([]);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].url).toBe("https://www.reuters.com/world/us/fed-holds-rates-2026-12-07/");
    expect(linhas[0].sourceDomain).toBe("reuters.com");
    expect(linhas[0].status).toBe("collected");
    expect(textoGuardadoPeloColetor(linhas[0].metadata)).toBe("Corpo da matéria.");
  });

  it("recusa outro host, matéria velha, sem título e repetida", () => {
    const { linhas, recusadas } = lerNoticiasDoColetor(
      [
        { ...base, url: "https://evil.com/reuters.com/x" },
        { ...base, url: "https://www.reuters.com/a/", published_at: "2026-12-05T12:00:00Z" },
        { ...base, url: "https://www.reuters.com/b/", title: "" },
        base,
        base,
      ],
      agora,
    );
    expect(linhas).toHaveLength(1);
    expect(recusadas.map((r) => r.motivo)).toEqual(["host fora da lista", "fora da janela de 24 horas", "sem título"]);
  });

  it("corpo que não é lista não grava nada", () => {
    expect(lerNoticiasDoColetor({}).linhas).toEqual([]);
  });
});
