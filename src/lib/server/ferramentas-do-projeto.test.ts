import { describe, expect, it } from "vitest";
import { ferramentasDoProjeto } from "./ferramentas-do-projeto";

describe("ferramentasDoProjeto", () => {
  it("devolve nada sem a chave declarada", () => {
    expect(ferramentasDoProjeto({ settings: {} })).toEqual([]);
    expect(ferramentasDoProjeto({ settings: { ferramentas: "x" } })).toEqual([]);
  });

  it("aceita só https com rótulo, até quatro", () => {
    const settings = {
      ferramentas: [
        { rotulo: "Newsletter", url: "https://listmonk.euajournal.com/admin" },
        { rotulo: "Sem https", url: "http://exemplo.com" },
        { rotulo: "Script", url: "javascript:alert(1)" },
        { rotulo: "", url: "https://sem-rotulo.com" },
        { rotulo: "Automações", url: "https://openreply.euajournal.com" },
        { rotulo: "A", url: "https://a.com" },
        { rotulo: "B", url: "https://b.com" },
        { rotulo: "C", url: "https://c.com" },
      ],
    };
    expect(ferramentasDoProjeto({ settings })).toEqual([
      { rotulo: "Newsletter", url: "https://listmonk.euajournal.com/admin" },
      { rotulo: "Automações", url: "https://openreply.euajournal.com/" },
      { rotulo: "A", url: "https://a.com/" },
      { rotulo: "B", url: "https://b.com/" },
    ]);
  });
});
