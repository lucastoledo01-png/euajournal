import { describe, expect, it } from "vitest";
import { aparelho, ehRobo, origemDaVisita, resumirVisitas } from "./visitas";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const o = (e: Partial<Parameters<typeof origemDaVisita>[0]>) => origemDaVisita({ userAgent: IPHONE, hostDoSite: "euajournal.com", ...e });

describe("o contador de visitas sem cookies (16/12/2026)", () => {
  it("dá nome à origem, e o utm vence o referenciador", () => {
    expect(o({ referrer: "https://chatgpt.com/" })).toBe("ChatGPT");
    expect(o({ utm: "chatgpt.com" })).toBe("ChatGPT");
    expect(o({ referrer: "https://www.google.com.br/" })).toBe("Google");
    expect(o({ referrer: "https://gemini.google.com/app" })).toBe("Gemini");
    expect(o({ referrer: "https://l.instagram.com/?u=x" })).toBe("Instagram");
    expect(o({ referrer: "https://www.google.com/", utm: "ig" })).toBe("Instagram");
    expect(o({ userAgent: `${IPHONE} Instagram 400.0` })).toBe("Instagram");
    expect(o({ referrer: "https://blog.exemplo.com/post?email=a@b.com" })).toBe("blog.exemplo.com");
    expect(o({ referrer: "" })).toBe("direto");
    expect(o({ utm: "<script>" })).toBe("direto");
  });
  it("página do próprio site não é visita nova", () => {
    expect(o({ referrer: "https://euajournal.com/artigos" })).toBe("interno");
    expect(o({ referrer: "https://chatgpt.com/", interno: true })).toBe("interno");
    const l = (path: string, referrer: string) => ({ path, referrer, user_agent: "celular", created_at: "2026-12-17T01:00:00Z" });
    const r = resumirVisitas([l("/", "ChatGPT"), l("/artigos/a", "interno"), l("/", "direto")], "America/Sao_Paulo");
    expect(r).toMatchObject({ paginas: 3, visitas: 2, deIa: 1, noCelular: 2, porDia: [{ dia: "2026-12-16", visitas: 2 }] });
    expect(r.maisLidas[0]).toEqual({ caminho: "/", vistas: 2 });
  });
  it("robô não conta, leitor conta", () => {
    expect(ehRobo("Mozilla/5.0 (compatible; GPTBot/1.2)")).toBe(true);
    expect(ehRobo(null)).toBe(true);
    expect(ehRobo(IPHONE)).toBe(false);
    expect(aparelho(IPHONE)).toBe("celular");
    expect(aparelho("Mozilla/5.0 (Macintosh)")).toBe("computador");
  });
});
