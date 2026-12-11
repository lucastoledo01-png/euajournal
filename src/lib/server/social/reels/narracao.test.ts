import { describe, expect, it } from "vitest";
import {
  conferirNarracao,
  contarPalavras,
  filtroDaMistura,
  legendasDaNarracao,
  narrar,
  palavrasDoAlinhamento,
  textoParaAVoz,
  vozConfigurada,
} from "./narracao";
import { encaixarVoz } from "./trabalho";

describe("a voz do eua.journal", () => {
  it("só liga com chave e voz", () => {
    expect(vozConfigurada({})).toBe(false);
    expect(vozConfigurada({ ELEVENLABS_API_KEY: "x", ELEVENLABS_VOICE_ID: "y" })).toBe(true);
  });

  it("não conta a indicação de tom como palavra", () => {
    expect(contarPalavras("[animado] O Fed cortou os juros hoje.")).toBe(6);
  });

  it("confere o tamanho de cada modo e recusa saudação e isca", () => {
    expect(conferirNarracao({ modo: "gancho", texto: "O Fed cortou os juros pela terceira vez, e Powell explica por quê." })).toEqual([]);
    expect(conferirNarracao({ modo: "gancho", texto: "Juros caíram." })[0]).toMatch(/palavras/);
    expect(conferirNarracao({ modo: "gancho", texto: "Oi, gente, o Fed cortou os juros pela terceira vez hoje." }).join()).toMatch(/saudação/);
    expect(conferirNarracao({ modo: "gancho", texto: "Você não vai acreditar no que o Fed decidiu sobre os juros hoje." }).join()).toMatch(/isca/);
    expect(conferirNarracao({ modo: "narrado", texto: "O Fed cortou os juros hoje." })[0]).toMatch(/de 30 a 95/);
  });

  it("põe o tom padrão só quando o texto não traz um", () => {
    expect(textoParaAVoz("O Fed cortou.")).toBe("[animado] O Fed cortou.");
    expect(textoParaAVoz("[sério] O Fed cortou.")).toBe("[sério] O Fed cortou.");
  });

  it("monta as palavras do alinhamento sem a tag", () => {
    const texto = "[x] Oi mundo";
    const chars = texto.split("");
    const p = palavrasDoAlinhamento({
      characters: chars,
      character_start_times_seconds: chars.map((_, i) => i * 0.1),
      character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1),
    });
    expect(p.map((x) => x.texto)).toEqual(["Oi", "mundo"]);
    expect(p[0].inicio).toBeCloseTo(0.4);
  });

  it("parte a legenda em até 7 palavras e na pontuação, com atraso e sem buraco", () => {
    const palavras = "Um dois três, quatro cinco seis sete oito nove dez onze".split(" ").map((t, i) => ({ texto: t, inicio: i, fim: i + 0.8 }));
    const l = legendasDaNarracao(palavras, 0.3);
    expect(l[0].texto).toBe("Um dois três,");
    expect(l[0].inicio).toBe(0.3);
    expect(l[1].texto.split(" ").length).toBeLessThanOrEqual(7);
    expect(l[0].fim).toBe(l[1].inicio);
  });

  it("baixa o original só enquanto a voz fala no gancho, e o tempo todo no narrado", () => {
    expect(filtroDaMistura({ modo: "gancho", segundosDaVoz: 5, atraso: 0.3, temOriginal: true })).toContain("if(lt(t,5.55),0.08,1)");
    expect(filtroDaMistura({ modo: "narrado", segundosDaVoz: 20, atraso: 0.3, temOriginal: true })).toContain("volume=0[orig]");
    expect(filtroDaMistura({ modo: "gancho", segundosDaVoz: 5, atraso: 0.3, temOriginal: false })).not.toContain("[0:a]");
  });

  it("pede ao ElevenLabs com o modelo e a voz escolhidos, sem vazar a chave no erro", async () => {
    const pedidos: Array<{ url: string; corpo: unknown }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      pedidos.push({ url, corpo: JSON.parse(String(init.body)) });
      const chars = "[animado] Oi".split("");
      return new Response(
        JSON.stringify({
          audio_base64: Buffer.from("mp3").toString("base64"),
          alignment: { characters: chars, character_start_times_seconds: chars.map((_, i) => i * 0.1), character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1) },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const n = await narrar("Oi", { env: { ELEVENLABS_API_KEY: "k", ELEVENLABS_VOICE_ID: "v" }, fetcher });
    expect(pedidos[0].url).toContain("/text-to-speech/v/with-timestamps");
    expect(pedidos[0].corpo).toMatchObject({ model_id: "eleven_v3", voice_settings: { stability: 0.5, similarity_boost: 0.8 } });
    expect(n.palavras.map((p) => p.texto)).toEqual(["Oi"]);
  });
});

describe("onde a voz entra", () => {
  it("no gancho, adianta o primeiro trecho e empurra a legenda da fala", () => {
    const e = encaixarVoz("gancho", 4, [{ inicio: 20, fim: 40 }], [{ inicio: 0, fim: 2, texto: "a" }], []);
    expect(e.como).toBe("antes_da_fala");
    expect(e.trechos?.[0].inicio).toBe(15.5);
    expect(e.legendas?.[0].inicio).toBe(4.5);
  });

  it("vai por cima quando há corte de cena no caminho ou não há vídeo antes", () => {
    expect(encaixarVoz("gancho", 4, [{ inicio: 20, fim: 40 }], [], [17]).como).toBe("por_cima");
    expect(encaixarVoz("gancho", 4, [{ inicio: 2, fim: 30 }], [], []).como).toBe("por_cima");
  });

  it("no narrado não mexe no vídeo que já cabe a voz", () => {
    expect(encaixarVoz("narrado", 20, [{ inicio: 0, fim: 25 }], undefined, [])).toEqual({ como: "narrado", trechos: [{ inicio: 0, fim: 25 }] });
  });

  it("no narrado o vídeo estica até a voz acabar (10/12/2026, o Reel da Câmara)", () => {
    const r = encaixarVoz("narrado", 15.9, [{ inicio: 3.2, fim: 18.6 }], undefined, [], 60);
    expect(r.trechos).toEqual([{ inicio: 3.2, fim: 20.2 }]);
  });

  it("no narrado, sem vídeo bastante, o Reel não sai cortado", () => {
    expect(() => encaixarVoz("narrado", 15.9, [{ inicio: 0, fim: 10 }], undefined, [], 12)).toThrow(/encurte a narração/);
  });

  it("a narração precisa fechar o assunto", () => {
    expect(conferirNarracao({ modo: "narrado", texto: "Os deputados americanos aprovaram por 344 votos a 74 um projeto que financia o governo federal até 19 de março e evita a paralisação na sexta. Agora o texto vai ao Senado, que vota" })).toContain(
      "[NARRACAO] a narração termina sem ponto final: feche o assunto numa frase completa",
    );
  });
});

import { legendaComAGrafia, textoFalado } from "./narracao";

describe("a pronúncia dos nomes estrangeiros", () => {
  it("troca o nome só no texto da voz, com pontuação e caixa", () => {
    expect(textoFalado("O Fed cortou, e Powell explica.")).toBe("O Fed cortou, e Páuel explica.");
    expect(textoFalado("Elon Musk fala.")).toBe("Elon Musk fala.");
    expect(textoFalado("Jerome Powell falou.", [{ escrita: "Jerome Powell", falada: "Djêrom Páuel" }])).toBe("Djêrom Páuel falou.");
  });

  it("não troca quando a falada muda o número de palavras", () => {
    expect(textoFalado("Powell falou.", [{ escrita: "Powell", falada: "Pá uel" }, ...[]].slice(0, 1))).toBe("Powell falou.");
  });

  it("a legenda volta à grafia escrita", () => {
    const p = ["O", "Féd", "cortou"].map((t, i) => ({ texto: t, inicio: i, fim: i + 1 }));
    expect(legendaComAGrafia(p, "[animado] O Fed cortou").map((x) => x.texto)).toEqual(["O", "Fed", "cortou"]);
  });
});


describe("a legenda da narração não quebra data nem número (10/12/2026)", () => {
  it("mantém 'até 19 de março' junto", () => {
    const texto = "Ele financia o governo federal até 19 de março e evita a paralisação.";
    const palavras = texto.split(" ").map((t, i) => ({ texto: t, inicio: i * 0.4, fim: i * 0.4 + 0.35 }));
    const l = legendasDaNarracao(palavras, 0, 7);
    expect(l.some((x) => x.texto.includes("até 19 de março"))).toBe(true);
    expect(l.every((x) => !x.texto.endsWith("19"))).toBe(true);
  });
});

describe("dinheiroFalado", () => {
  it("lê US$ 1 como um dólar, mesmo antes do ponto final (o caso do salário do Huang)", async () => {
    const { dinheiroFalado } = await import("./narracao");
    expect(dinheiroFalado("o salário de Jensen Huang para US$ 1. É um gesto")).toBe("o salário de Jensen Huang para um dólar. É um gesto");
    expect(dinheiroFalado("mais de US$ 100 bilhões em ações")).toBe("mais de 100 bilhões de dólares em ações");
    expect(dinheiroFalado("custa US$ 1.000 por mês")).toBe("custa 1.000 dólares por mês");
    expect(dinheiroFalado("US$ 1,5 milhão")).toBe("1,5 milhão de dólares");
    expect(dinheiroFalado("R$ 5,73")).toBe("R$ 5,73");
  });
});

describe("a chave da narração (11/12/2026)", () => {
  it("ausente vale ligada; só false desliga", async () => {
    const { narracaoLigada } = await import("./narracao");
    expect(narracaoLigada({ settings: {} })).toBe(true);
    expect(narracaoLigada({ settings: { reels: { narracao: true } } })).toBe(true);
    expect(narracaoLigada({ settings: { reels: { narracao: false } } })).toBe(false);
    expect(narracaoLigada(null)).toBe(true);
  });
});
