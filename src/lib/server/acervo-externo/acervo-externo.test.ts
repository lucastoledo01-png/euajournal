import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acrescentarConsultas, termoDaPauta, termosNovos } from "./consultas";
import { arquivoDaFoto, caminhoSeguro, fotosDaPauta, fotosDoCatalogo, lerCatalogo } from "./catalogo";

// Registro real do catálogo da coleta (02/12/2026), encurtado.
const REGISTRO = {
  caminho_relativo: "eu_says_cyprus_is_ready_for_schengen_membership_2026_12_01/01_2400x1600.jpg",
  titulo_materia: null,
  legenda_completa:
    "European Commission President Ursula von der Leyen speaks with Cyprus President Nikos Christodoulides as leaders gather in Brussels. REUTERS/Stephanie Lecocq",
  credito: "REUTERS/Stephanie Lecocq",
  pauta: "https://www.reuters.com/world/eu-says-cyprus-is-ready-for-schengen-membership-2026-12-01/",
  url_materia: "https://www.reuters.com/world/eu-says-cyprus-is-ready-for-schengen-membership-2026-12-01/",
  largura: 2400,
  altura: 1600,
  data_coleta: "2026-12-03T01:27:26+00:00",
};

describe("termo da pauta", () => {
  it("usa o nome do protagonista, um só, e não a consulta de banco de foto", () => {
    expect(termoDaPauta({ storyId: "a", atores: ["Jensen Huang", "Nvidia", "Congresso"], cena: "computer chip semiconductor closeup" })).toBe(
      "Jensen Huang",
    );
    // 04/12/2026: com dois nomes, o banco só casava foto dos dois juntos e devolvia zero.
    expect(termoDaPauta({ storyId: "a", atores: ["Elon Musk", "Jensen Huang"] })).toBe("Elon Musk");
  });
  it("sem ator, vale a cena", () => {
    expect(termoDaPauta({ storyId: "a", atores: [], cena: "White House Christmas decorations" })).toBe("White House Christmas decorations");
  });
  it("nunca vira comentário nem quebra linha", () => {
    expect(termoDaPauta({ storyId: "a", atores: ["# Trump\nVance"] })).toBe("Trump Vance");
    expect(termoDaPauta({ storyId: "a", atores: ["Trump", "Vance"] })).toBe("Trump");
  });
});

describe("queries.txt", () => {
  it("não repete o que o arquivo já tem, sem diferença de caixa, e ignora comentário", () => {
    expect(termosNovos("# Nvidia\nFormula 1\n", ["formula 1", "Nvidia", "Nvidia", ""])).toEqual(["Nvidia"]);
  });

  it("acrescenta no fim sem reescrever, e sem ACERVO_PATH não escreve nada", async () => {
    const pasta = await mkdtemp(path.join(tmpdir(), "acervo-"));
    await writeFile(path.join(pasta, "queries.txt"), "# pautas\nNvidia");
    const r = await acrescentarConsultas(["Jensen Huang", "nvidia"], { ACERVO_PATH: pasta });
    expect(r).toMatchObject({ ok: true, acrescentados: ["Jensen Huang"] });
    expect(await readFile(path.join(pasta, "queries.txt"), "utf8")).toBe("# pautas\nNvidia\nJensen Huang\n");
    expect(await acrescentarConsultas(["X"], {})).toEqual({ ok: false, motivo: "ACERVO_PATH não configurado" });
  });
});

describe("catálogo", () => {
  it("lê o registro da coleta como foto", () => {
    const [f] = fotosDoCatalogo([REGISTRO, { caminho_relativo: "../../etc/passwd" }, null, "lixo"]);
    expect(f).toMatchObject({ caminho: REGISTRO.caminho_relativo, credito: "REUTERS/Stephanie Lecocq", largura: 2400, titulo: "" });
    expect(fotosDoCatalogo([REGISTRO, { caminho_relativo: "../../etc/passwd" }])).toHaveLength(1);
  });

  it("caminho fora da pasta ou que não é imagem não é servido", () => {
    expect(caminhoSeguro("../segredo.jpg")).toBeNull();
    expect(caminhoSeguro("a/../../b.jpg")).toBeNull();
    expect(caminhoSeguro("/etc/x.jpg")).toBeNull();
    expect(caminhoSeguro("a/.env")).toBeNull();
    expect(caminhoSeguro("a/01.JPG")).toBe("a/01.JPG");
    expect(arquivoDaFoto("a/01.jpg", { ACERVO_PATH: "/var/data/acervo" })).toBe("/var/data/acervo/a/01.jpg");
    expect(arquivoDaFoto("a/01.jpg", {})).toBeNull();
  });

  it("a pauta casa por todas as palavras do termo, não por uma solta", () => {
    const fotos = fotosDoCatalogo([REGISTRO]);
    expect(fotosDaPauta(fotos, ["Ursula von der Leyen"])).toHaveLength(1);
    expect(fotosDaPauta(fotos, ["Ursula Andress"])).toHaveLength(0);
    expect(fotosDaPauta(fotos, [""])).toHaveLength(0);
  });

  it("sem ACERVO_PATH diz que não está configurado; sem catálogo ainda, lista vazia", async () => {
    expect(await lerCatalogo({})).toMatchObject({ ok: false, configurado: false });
    const pasta = await mkdtemp(path.join(tmpdir(), "acervo-"));
    expect(await lerCatalogo({ ACERVO_PATH: pasta })).toEqual({ ok: true, fotos: [] });
    await writeFile(path.join(pasta, "catalogo_geral.json"), JSON.stringify([REGISTRO]));
    const r = await lerCatalogo({ ACERVO_PATH: pasta });
    expect(r.ok && r.fotos).toHaveLength(1);
  });
});

describe("sem ator, o termo sai do nome próprio do título (ensaio do plano de 01/12/2026)", () => {
  it("os títulos reais do plano viram nome, e não a cena de banco de imagem", async () => {
    const { nomeDoTitulo } = await import("./consultas");
    expect(nomeDoTitulo("Trump serious about Nvidia stake as White House monitors Huang")).toBe("Trump");
    expect(nomeDoTitulo("Nvidia anuncia supercomputador para data centers espaciais")).toBe("Nvidia");
    expect(nomeDoTitulo("First lady Melania Trump unveils White House Christmas decorations")).toBe("Melania Trump");
    expect(nomeDoTitulo("Trump's AI plan: what changes")).toBe("Trump");
    expect(nomeDoTitulo("juros sobem de novo")).toBe("");
    expect(nomeDoTitulo("Natal na Casa Branca")).toBe("Christmas");
    expect(nomeDoTitulo("Casa Branca se transforma em jardim de Natal com decoração de Melania")).toBe("White House");
  });

  it("ator continua mandando; sem ator e sem nome no título, vale a cena", () => {
    expect(termoDaPauta({ storyId: "a", atores: ["Jensen Huang"], titulo: "Trump serious about Nvidia", cena: "chip" })).toBe("Jensen Huang");
    expect(termoDaPauta({ storyId: "a", atores: [], titulo: "Trump serious about Nvidia", cena: "computer chip semiconductor closeup" })).toBe("Trump");
    expect(termoDaPauta({ storyId: "a", atores: [], titulo: "juros sobem de novo", cena: "stock market traders" })).toBe("stock market traders");
  });
});
