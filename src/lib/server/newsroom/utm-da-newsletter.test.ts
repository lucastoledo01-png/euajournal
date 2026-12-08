import { describe, expect, it } from "vitest";
import { linkCompartilhadoDaNewsletter } from "./utm-da-newsletter";

describe("UTM do link compartilhado da newsletter", () => {
  it("marca origem, meio, campanha e a edição", () => {
    const u = new URL(linkCompartilhadoDaNewsletter("https://euajournal.com/artigos/edicao-2026-12-08", "2026-12-08"));
    expect(u.pathname).toBe("/artigos/edicao-2026-12-08");
    expect(u.searchParams.get("utm_source")).toBe("whatsapp");
    expect(u.searchParams.get("utm_medium")).toBe("compartilhamento");
    expect(u.searchParams.get("utm_campaign")).toBe("newsletter");
    expect(u.searchParams.get("utm_content")).toBe("2026-12-08");
  });
});
