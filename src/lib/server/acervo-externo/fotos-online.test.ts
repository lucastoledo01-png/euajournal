import { describe, expect, it } from "vitest";
import { creditoLivre, fotoLivre } from "./foto-livre";
import { atenderFilaDeFotos, citaOTermo, doCommons, nomeParaBuscar, proximaDaFila } from "./fotos-online";
import { NOME_DO_SERVIDOR, type chamarWorker } from "./worker";
import { assetDoRegistro } from "@/lib/server/visual/acervo/worker-remoto";
import { creditoDoAsset } from "@/lib/credito-da-capa";
import type { EntidadeVisual } from "@/lib/server/visual/tipos";
import type { CandidatoDoCommons } from "@/lib/server/visual/wikimedia";

const AGORA = Date.parse("2026-12-17T15:00:00Z");
const env = { ACERVO_WORKER_URL: "http://w", ACERVO_API_TOKEN: "t", NEXT_PUBLIC_SITE_URL: "https://x" } as unknown as NodeJS.ProcessEnv;

describe("o crédito da foto livre", () => {
  it("vai e volta com autor, banco e licença", () => {
    const c = creditoLivre("Kayo Magalhães", "Câmara dos Deputados", "CC BY 4.0");
    expect(c).toBe("Kayo Magalhães/Câmara dos Deputados (CC BY 4.0)");
    expect(fotoLivre({ fonte: "banco_oficial", credito: c })).toMatchObject({ autor: "Kayo Magalhães", origem: "Câmara dos Deputados", licenca: "CC BY 4.0", aceita: true });
  });
  it("a foto da Reuters não é livre, e licença que proíbe uso comercial fica pendente", () => {
    expect(fotoLivre({ fonte: "reuters", credito: "REUTERS/Adam Gray" })).toBeNull();
    expect(fotoLivre({ fonte: "wikimedia_commons", credito: "Fulano (CC BY-NC 4.0)" })?.aceita).toBe(false);
  });
  it("chega à peça com a origem dela, e nunca como Reuters", () => {
    const base = { hash_url: "a".repeat(16), pauta: "Trump", url_materia: "https://commons.wikimedia.org/wiki/File:X.jpg", data_coleta: "", largura: 2160, altura: 1440 };
    const livre = assetDoRegistro({ ...base, fonte: "wikimedia_commons", credito: "Gage Skidmore (CC BY-SA 4.0)" }, "Trump", env)!;
    expect(livre).toMatchObject({ source: "wikimedia_commons", author: "Gage Skidmore", license: "CC BY-SA 4.0", rightsStatus: "verified" });
    expect(creditoDoAsset(livre)).toMatchObject({ autor: "Gage Skidmore", origem: "Wikimedia Commons" });
    expect(assetDoRegistro({ ...base, fonte: "reuters", credito: "REUTERS/Adam Gray" }, "Trump", env)).toMatchObject({ source: "acervo_worker", rightsStatus: "needs_review" });
  });
});

const candidato = (extra: Partial<CandidatoDoCommons>): CandidatoDoCommons => ({
  arquivo: "File:Jerome Powell 2026.jpg", imageUrl: "https://upload.wikimedia.org/a.jpg", paginaUrl: "https://commons.wikimedia.org/a", autor: "Fed",
  licenca: "Public domain", licencaUrl: "", descricao: "", categorias: "", largura: 3000, altura: 2000, mime: "image/jpeg", data: "2026-10-01", ...extra,
});
const powell = { nome: "Jerome Powell", normalizado: "jerome powell", tipo: "person", imagemPrincipal: "Retrato oficial.jpg" } as EntidadeVisual;

describe("a escolha no Commons", () => {
  it("exige o nome no arquivo ou na legenda, o tamanho e a licença; a mais nova vem antes", () => {
    const fotos = doCommons("Jerome Powell", [
      candidato({ arquivo: "File:Jerome Powell 2019.jpg", data: "2019-01-01" }),
      candidato({}),
      candidato({ arquivo: "File:Reunião do Fed.jpg" }),
      candidato({ arquivo: "File:Jerome Powell pequena.jpg", largura: 800 }),
      candidato({ arquivo: "File:Jerome Powell nc.jpg", licenca: "CC BY-NC 4.0" }),
      candidato({ arquivo: "File:Retrato oficial.jpg", data: "2018" }),
    ], powell);
    expect(fotos.map((f) => f.titulo)).toEqual(["Jerome Powell 2026", "Jerome Powell 2019", "Jerome Powell: imagem declarada no Wikidata"]);
    expect(fotos.every((f) => citaOTermo("Jerome Powell", f.titulo))).toBe(true);
  });
});

it("o sobrenome conhecido vira nome completo, e caricatura não é foto", () => {
  expect(nomeParaBuscar("Trump")).toBe("Donald Trump");
  expect(nomeParaBuscar("SpaceX")).toBe("SpaceX");
  expect(doCommons("Jerome Powell", [candidato({ arquivo: "File:Jerome Powell - Caricature.jpg" })], powell)).toEqual([]);
});

it("palavra comum não é a empresa de mesmo nome", () => {
  const anthropic = { nome: "Anthropic", normalizado: "anthropic", tipo: "company", imagemPrincipal: null } as EntidadeVisual;
  const fotos = doCommons("Anthropic", [candidato({ arquivo: "File:Fragment with the anthropic figure of Anthousa.jpg" }), candidato({ arquivo: "File:Anthropic office.jpg" })], anthropic);
  expect(fotos.map((f) => f.titulo)).toEqual(["Anthropic office"]);
});

it("citar a pessoa não basta: faixa contra ela e reunião com dez nomes ficam de fora", () => {
  const trump = { nome: "Donald Trump", normalizado: "donald trump", tipo: "person", imagemPrincipal: null } as EntidadeVisual;
  const fotos = doCommons("Trump", [
    candidato({ arquivo: "File:Kill Trump banner in Mosalla.jpg" }),
    candidato({ arquivo: "File:Prime Minister Andy Burnham G20 Handover.jpg", descricao: "Prime Minister Andy Burnham G20 Handover with US President Donald Trump" }),
    candidato({ arquivo: "File:Donald Trump at the White House.jpg" }),
  ], trump);
  expect(fotos.map((f) => f.titulo)).toEqual(["Donald Trump at the White House"]);
});

describe("a fila", () => {
  it("pega a pendente mais antiga das últimas 48 horas e a largada no meio", () => {
    const i = (termo: string, estado: string, horas: number, minutos = 0) => ({
      termo, estado, criada: new Date(AGORA - horas * 3_600_000).toISOString(), atualizada: new Date(AGORA - minutos * 60_000).toISOString(),
    });
    expect(proximaDaFila([i("velha", "pendente", 72), i("a", "pendente", 2), i("b", "pendente", 5)], AGORA)?.termo).toBe("b");
    expect(proximaDaFila([i("a", "coletando", 2, 3)], AGORA)).toBeNull();
    expect(proximaDaFila([i("a", "coletando", 2, 15)], AGORA)?.termo).toBe("a");
  });

  const worker = (coletor: { online: boolean; nome?: string }) => {
    const pedidos: Array<{ caminho: string; corpo?: unknown }> = [];
    const chamar = (async (caminho: string, o: { corpo?: unknown } = {}) => {
      pedidos.push({ caminho, corpo: o.corpo });
      if (caminho.startsWith("/niveis")) return { ok: true, corpo: { nivel1_coletor: coletor } };
      if (caminho === "/fila") return { ok: true, corpo: { pendentes: [{ termo: "Trump", estado: "pendente", criada: new Date(AGORA).toISOString() }] } };
      return { ok: true, corpo: {} };
    }) as unknown as typeof chamarWorker;
    return { chamar, pedidos };
  };
  const foto = { fonte: "wikimedia_commons" as const, imageUrl: "https://u/a.jpg", pagina: "p", titulo: "Trump", legenda: "", credito: "A (CC0)", data: "" };

  it("com o computador ligado, nem lê a fila", async () => {
    const { chamar, pedidos } = worker({ online: true, nome: "Mac" });
    expect(await atenderFilaDeFotos(null, { env, chamar, agoraMs: AGORA })).toEqual({ situacao: "computador ligado" });
    expect(pedidos.map((p) => p.caminho)).toEqual(["/niveis?termo=fila"]);
  });
  it("com ele desligado, entrega e relata; o próprio sinal não o segura", async () => {
    for (const coletor of [{ online: false }, { online: true, nome: NOME_DO_SERVIDOR }]) {
      const { chamar, pedidos } = worker(coletor);
      const r = await atenderFilaDeFotos(null, { env, chamar, agoraMs: AGORA, buscar: async () => ({ fotos: [foto], notas: [] }), enviar: async () => "subiu" });
      expect(r).toMatchObject({ situacao: "atendida", termo: "Trump", estado: "ok", subiram: 1 });
      expect(pedidos.at(-1)).toMatchObject({ caminho: "/fila/estado", corpo: { estado: "ok", fotos: 1 } });
    }
  });
  it("sem foto livre, diz que a Reuters depende do computador", async () => {
    const { chamar, pedidos } = worker({ online: false });
    await atenderFilaDeFotos(null, { env, chamar, agoraMs: AGORA, buscar: async () => ({ fotos: [], notas: [] }) });
    expect(pedidos.at(-1)?.corpo).toMatchObject({ estado: "sem_resultado", motivo: expect.stringContaining("Reuters") });
  });
});
