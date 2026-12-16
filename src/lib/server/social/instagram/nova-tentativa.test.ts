import { describe, expect, it } from "vitest";
import { adiarPublicacao, proximaTentativa, recusaQuePassa } from "./nova-tentativa";

// 15:00 de Brasília.
const AGORA = Date.parse("2026-12-15T18:00:00Z");
const PERMISSAO = "Falha ao criar o container do Reel: (#10) Requires instagram_content_publish permission to manage the object";
const SUMIU =
  "Falha ao criar o container do slide 1: Unsupported post request. Object with ID '178' does not exist, cannot be loaded due to missing permissions, or does not support this operation";

function banco(entrada: { status?: string; vizinhos?: string[]; conteudo?: Record<string, unknown> } = {}) {
  const linha: Record<string, unknown> = {
    id: "p1",
    status: entrada.status ?? "generated",
    content_json: { headline: "x", ...entrada.conteudo },
    slides_manifest: [{ index: 1, url: "u", sha256: "s", provider_child_id: "velho" }],
  };
  const client = {
    from: () => {
      let campos: Record<string, unknown> | null = null;
      const filtros: Record<string, unknown> = {};
      const q: Record<string, unknown> = {
        select: () => q, in: () => q, neq: () => q, gte: () => q,
        eq: (c: string, v: unknown) => ((filtros[c] = v), q),
        update: (c: Record<string, unknown>) => ((campos = c), q),
        maybeSingle: async () => ({ data: linha, error: null }),
        then: (ok: (r: unknown) => unknown) => {
          if (!campos) return ok({ data: (entrada.vizinhos ?? []).map((s, i) => ({ id: `v${i}`, scheduled_at: s, dry_run: false })), error: null });
          if (filtros.status !== linha.status) return ok({ data: [], error: null });
          Object.assign(linha, campos);
          return ok({ data: [{ id: "p1" }], error: null });
        },
      };
      return q;
    },
  };
  return { client: client as never, linha };
}
const post = (conteudo: unknown = {}) => ({ id: "p1", projectId: "pr", conteudo });

describe("recusa da Meta que passa (16/12/2026)", () => {
  it("reconhece as duas mensagens reais, e só na criação do container", () => {
    expect(recusaQuePassa(PERMISSAO)).toBe(true);
    expect(recusaQuePassa(SUMIU)).toBe(true);
    // Depois de publicar, tentar de novo poderia duplicar o post.
    expect(recusaQuePassa(PERMISSAO.replace("criar o container", "publicar o container"))).toBe(false);
    expect(recusaQuePassa("Falha ao criar o container do slide 2: The image format is not supported")).toBe(false);
    expect(recusaQuePassa("SOCIAL_ARTIFACT_HASH_MISMATCH: arte mudou")).toBe(false);
  });

  it("volta para a agenda em 30 minutos, sem os containers velhos", async () => {
    const { client, linha } = banco();
    const r = await adiarPublicacao(client, post(), PERMISSAO, AGORA);
    expect(r).toEqual({ quando: "2026-12-15T18:30:00.000Z", vezes: 1 });
    expect(linha.status).toBe("scheduled");
    expect(linha.slides_manifest).toEqual([{ index: 1, url: "u", sha256: "s", provider_child_id: null }]);
    expect(linha.content_json).toMatchObject({ headline: "x", nova_tentativa: { vezes: 1 } });
  });

  it("não cola em outro post agendado, nem cai na madrugada", async () => {
    const { client } = banco({ vizinhos: ["2026-12-15T18:40:00Z"] });
    expect((await adiarPublicacao(client, post(), PERMISSAO, AGORA))?.quando).toBe("2026-12-15T19:25:00.000Z");
    const noite = banco();
    expect((await adiarPublicacao(noite.client, post(), PERMISSAO, Date.parse("2026-12-16T01:20:00Z")))?.quando).toBe("2026-12-16T09:15:00.000Z");
  });

  it("desiste depois de 24 horas da primeira recusa", () => {
    const desde = (h: number) => ({ nova_tentativa: { primeira_em: new Date(AGORA - h * 3_600_000).toISOString(), vezes: 7 } });
    expect(proximaTentativa(desde(23), PERMISSAO, AGORA)?.vezes).toBe(8);
    expect(proximaTentativa(desde(24), PERMISSAO, AGORA)).toBeNull();
  });

  it("não mexe na linha que não é deste giro", async () => {
    const { client, linha } = banco({ status: "published" });
    expect(await adiarPublicacao(client, post(), PERMISSAO, AGORA)).toBeNull();
    expect(linha.status).toBe("published");
  });
});
