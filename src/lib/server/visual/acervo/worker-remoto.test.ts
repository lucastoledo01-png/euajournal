import { afterEach, describe, expect, it, vi } from "vitest";
import { imagemDoWorker } from "./worker-remoto";

const pauta = {
  storyId: "fed-1",
  titulo: "Fed corta juros",
  categoria: "economia",
  classificacao: { atores: [], lugares: [], acontecimento: [] },
};
const env = {
  ACERVO_WORKER_URL: "http://worker:80",
  ACERVO_API_TOKEN: "token-de-teste",
  ACERVO_WORKER_LICENSE_APPROVED: "true",
  NEXT_PUBLIC_SITE_URL: "https://euajournal.com",
};
const foto = {
  hash_url: "0123456789abcdef",
  caminho_relativo: "fed/foto.jpg",
  pauta: "Fed corta juros",
  titulo_materia: "Fed lowers rates",
  url_materia: "https://www.reuters.com/test",
  data_coleta: "2026-12-03T12:00:00Z",
  largura: 2400,
  altura: 1600,
};

afterEach(() => vi.unstubAllGlobals());

describe("Acervo Worker como fonte primária", () => {
  it("enfileira a pauta e devolve a imagem do catálogo", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ images: [foto], pending: false }));
    vi.stubGlobal("fetch", fetcher);
    const resultado = await imagemDoWorker(pauta, { env });
    expect(resultado?.asset?.imageUrl).toBe("https://euajournal.com/api/acervo-worker/imagem/0123456789abcdef");
    expect(resultado?.asset?.source).toBe("acervo_worker");
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ query: "Fed corta juros", exclude: [] });
  });

  it("exclui a foto reprovada e usa o fallback quando não há outra", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ images: [], pending: true }));
    vi.stubGlobal("fetch", fetcher);
    const resultado = await imagemDoWorker(pauta, {
      env,
      jaUsadasRecentemente: ["https://euajournal.com/api/acervo-worker/imagem/0123456789abcdef"],
    });
    expect(resultado).toBeNull();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).exclude).toEqual(["0123456789abcdef"]);
  });

  it("não consulta o worker sem habilitação editorial", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(await imagemDoWorker(pauta, { env: { ...env, ACERVO_WORKER_LICENSE_APPROVED: "false" } })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
