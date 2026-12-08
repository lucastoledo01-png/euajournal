import { describe, expect, it } from "vitest";
import { GTM_ID, paginaMedida, scriptDoTagManager } from "./medicao";

describe("medição do portal", () => {
  it("o painel não é medido, o resto do portal é", () => {
    expect(paginaMedida("/admin")).toBe(false);
    expect(paginaMedida("/admin/desbuguei/aprovacao")).toBe(false);
    expect(paginaMedida("/")).toBe(true);
    expect(paginaMedida("/artigos/x")).toBe(true);
    expect(paginaMedida("/administracao-publica")).toBe(true);
  });

  it("o consentimento padrão negado vem antes do carregamento do contêiner", () => {
    const s = scriptDoTagManager();
    const padrao = s.indexOf("'consent','default'");
    const contêiner = s.indexOf("gtm.js?id=");
    expect(padrao).toBeGreaterThanOrEqual(0);
    expect(contêiner).toBeGreaterThan(padrao);
    expect(s).toContain("analytics_storage:'denied'");
    expect(s).toContain(JSON.stringify(GTM_ID));
  });

  it("o script é JavaScript válido", () => {
    expect(() => new Function(scriptDoTagManager())).not.toThrow();
  });
});
