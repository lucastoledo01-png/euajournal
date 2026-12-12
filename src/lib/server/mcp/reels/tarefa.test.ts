import { describe, expect, it } from "vitest";
import { candidatosEmMemoria, type CandidatoDeReel, type PreparoDoReel } from "@/lib/server/social/reels/candidatos";
import { tarefasEmMemoria } from "../tarefas-store";
import {
  abrirEscritaDoReel,
  conferirTextoDoReel,
  conferirEtiqueta,
  conferirTrechosELegendas,
  entregarEscritaDoReel,
  materialDoCandidato,
  reabrirEscritaDoReel,
} from "./tarefa";

const PREPARO: PreparoDoReel = {
  videoUrl: "https://x/origem.mp4",
  videoPath: "p/c1/origem.mp4",
  folhaUrl: "https://x/folha.jpg",
  original: { largura: 1280, altura: 720, segundos: 32 },
  corte: { a: { x: 0, y: 20, largura: 1280, altura: 692 }, b: { x: 440, y: 0, largura: 404, altura: 720 } },
  tarefaId: null,
};

function candidato(): CandidatoDeReel {
  return {
    id: "c1",
    projectId: "p1",
    fonte: "instagram",
    origemId: "178",
    permalink: "https://www.instagram.com/reel/x/",
    urlVideo: "https://cdn/x.mp4",
    autor: "perfil",
    titulo: "Trump anuncia tarifa de 50% sobre aço importado",
    legenda: "Trump anunciou nesta terça, na Casa Branca, tarifa de 50% sobre o aço importado.",
    publicadoEm: "2026-10-28T10:00:00Z",
    metricas: { historia: "Trump anuncia tarifa de 50% sobre aço" },
    nota: 70,
    estado: "escolhida",
    motivo: null,
    preparo: { ...PREPARO },
    texto: null,
    socialPostId: null,
    criadaEm: "2026-10-28T10:00:00Z",
    atualizadaEm: "2026-10-28T10:00:00Z",
  };
}

const BOM = {
  molde: "a",
  rotulo: "Tarifas",
  categoria: "Economia",
  linhas: ["TRUMP", "TARIFA DE 50%", "SOBRE O AÇO"],
  destaque: 1,
  legenda: {
    gancho: "Trump anunciou nesta terça uma tarifa de 50% sobre o aço importado.",
    paragrafos: ["O anúncio foi feito na Casa Branca."],
  },
};

describe("o texto do Reel", () => {
  const material = materialDoCandidato(candidato(), PREPARO);

  it("aceita o texto ancorado no material, com o corte proposto do molde", () => {
    const r = conferirTextoDoReel(BOM, material);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.texto.rotulo).toBe("TARIFAS");
    expect(r.texto.corte).toEqual(PREPARO.corte.a);
    expect(r.texto.manchete).toBe("TRUMP TARIFA DE 50% SOBRE O AÇO");
  });

  it("recusa número que o material não tem", () => {
    const r = conferirTextoDoReel({ ...BOM, linhas: ["TRUMP", "TARIFA DE 75%", "SOBRE O AÇO"] }, material);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivos.join(" ")).toContain("SEM_LASTRO");
  });

  it("tira o travessão sozinho e recusa corte fora do vídeo", () => {
    const r = conferirTextoDoReel(
      { ...BOM, legenda: { gancho: "Trump anunciou nesta terça uma tarifa de 50% — sobre o aço importado.", paragrafos: [] }, corte: { x: 1000, y: 0, largura: 400, altura: 300 } },
      material,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    // `limparVicios` já troca o travessão; a conferência é a rede de baixo.
    expect(r.motivos.some((m) => m.startsWith("[TRAVESSAO]"))).toBe(false);
    expect(r.motivos.some((m) => m.startsWith("[CORTE]"))).toBe(true);
  });
});

describe("o laço da tarefa", () => {
  it("aceita, grava o texto no candidato, e a reprovação do painel reabre com o motivo", async () => {
    const tarefas = tarefasEmMemoria();
    const candidatos = candidatosEmMemoria([candidato()]);
    const c = candidatos.todos[0];
    const t = await abrirEscritaDoReel("p1", "2026-10-28", materialDoCandidato(c, PREPARO), tarefas);
    c.preparo = { ...PREPARO, tarefaId: t.id };

    const r = await entregarEscritaDoReel(t, BOM, "claude", { tarefas, candidatos });
    expect(r.desfecho).toBe("pronto");
    expect(c.texto?.molde).toBe("a");

    c.estado = "pronta";
    c.socialPostId = "post-1";
    const reaberta = await reabrirEscritaDoReel(c, "a linha do meio está errada", { tarefas, candidatos });
    expect(reaberta?.estado).toBe("reparar");
    expect(String(reaberta?.instrucao.user)).toContain("a linha do meio está errada");
    expect(c.estado).toBe("escolhida");
    expect(c.texto).toBeNull();
    expect(c.socialPostId).toBe("post-1");
  });

  it("descarta depois do teto de reparos, e o candidato vai junto", async () => {
    const tarefas = tarefasEmMemoria();
    const candidatos = candidatosEmMemoria([candidato()]);
    let t = await abrirEscritaDoReel("p1", "2026-10-28", materialDoCandidato(candidatos.todos[0], PREPARO), tarefas);
    const ruim = { ...BOM, linhas: ["TRUMP", "TARIFA DE 75%", "AÇO"] };
    const env = { MAX_SOCIAL_REPAIR_ATTEMPTS: "2" };
    let r = await entregarEscritaDoReel(t, ruim, "claude", { tarefas, candidatos, env });
    expect(r.desfecho).toBe("reparar");
    t = (await tarefas.porId(t.id))!;
    r = await entregarEscritaDoReel(t, ruim, "claude", { tarefas, candidatos, env });
    expect(r.desfecho).toBe("reparar");
    t = (await tarefas.porId(t.id))!;
    r = await entregarEscritaDoReel(t, ruim, "claude", { tarefas, candidatos, env });
    expect(r.desfecho).toBe("descartado");
    expect(candidatos.todos[0].estado).toBe("descartada");
  });
});

describe("o molde do vídeo vertical", () => {
  it("vídeo vertical vai sempre para o molde B, inteiro: em pé não tem corte (10/11/2026)", () => {
    const vertical = {
      ...PREPARO,
      original: { largura: 720, altura: 1280, segundos: 32 },
      corte: { a: { x: 0, y: 300, largura: 720, altura: 720 }, b: PREPARO.corte.b },
    };
    const material = materialDoCandidato(candidato(), vertical);
    const r = conferirTextoDoReel({ ...BOM, rosto: null }, material);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.texto.molde).toBe("b");
    expect(r.texto.corte).toBeNull();
  });

  it("o corte que o Claude manda para o vídeo em pé é ignorado: ele tirava a cabeça para fugir do logotipo", () => {
    // O Reel da ABC no X (480x852): o corte começava em y 130, abaixo do logotipo, e cortou a cabeça do Trump.
    const abc = { ...PREPARO, original: { largura: 480, altura: 852, segundos: 60 }, corte: { a: null, b: null } };
    const material = materialDoCandidato(candidato(), abc);
    const r = conferirTextoDoReel({ ...BOM, molde: "b", rosto: null, corte: { x: 37, y: 130, largura: 406, altura: 722 } }, material);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.texto.corte).toBeNull();
  });

  /*
   * O Reel do Trump de 11/12/2026 (Reuters, 608x1080), com as medidas lidas no
   * quadro de 1 s do vídeo de verdade: a cabeça de y 60 a 470, a data da
   * Reuters em y 150, a faixa de manchete de y 615 a 755 e a legenda gravada em
   * inglês a partir de y 770.
   */
  const TRUMP = { ...PREPARO, original: { largura: 608, altura: 1080, segundos: 36 }, corte: { a: null, b: null } };
  const ROSTO = { x: 150, y: 60, largura: 370, altura: 410 };

  it("em pé, o corte sai do rosto: a cabeça fica no meio da largura e perto de 38% da altura (12/12/2026)", () => {
    const r = conferirTextoDoReel({ ...BOM, molde: "b", rosto: ROSTO }, materialDoCandidato(candidato(), TRUMP));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.texto.corte!;
    expect(c.largura / c.altura).toBeCloseTo(9 / 16, 1);
    expect(c.largura).toBeGreaterThanOrEqual(360);
    // A cabeça inteira dentro, com folga acima do cabelo e o queixo antes do fim.
    expect(c.y).toBeLessThanOrEqual(ROSTO.y);
    expect(c.y + c.altura).toBeGreaterThan(ROSTO.y + ROSTO.altura);
    const centroY = (ROSTO.y + ROSTO.altura / 2 - c.y) / c.altura;
    const centroX = (ROSTO.x + ROSTO.largura / 2 - c.x) / c.largura;
    // No vídeo inteiro o centro da cabeça ficava em 25% da altura.
    expect(centroY).toBeGreaterThan(0.3);
    expect(Math.abs(centroX - 0.5)).toBeLessThan(0.05);
    // A legenda gravada em inglês (de y 770) fica fora do corte.
    expect(c.y + c.altura).toBeLessThanOrEqual(790);
    expect(r.texto.rosto).toEqual(ROSTO);
  });

  it("em pé, sem dizer onde está o rosto, volta para reparo", () => {
    const r = conferirTextoDoReel({ ...BOM, molde: "b" }, materialDoCandidato(candidato(), TRUMP));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivos.join(" ")).toContain("[ROSTO]");
  });

  it("borrar leva a manchete e a data da Reuters, com horário; caixa no rosto ou grande demais volta", () => {
    const material = materialDoCandidato(candidato(), TRUMP);
    const manchete = { x: 60, y: 615, largura: 420, altura: 140, inicio: 0, fim: 6 };
    const ok = conferirTextoDoReel({ ...BOM, molde: "b", rosto: ROSTO, borrar: [manchete] }, material);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.texto.borrar).toHaveLength(1);
    expect(ok.texto.borrar![0]).toMatchObject({ inicio: 0, fim: 6 });
    // A folga de 2% (12 px) entra em volta da marcação.
    expect(ok.texto.borrar![0].x).toBeLessThan(60);

    const naCabeca = conferirTextoDoReel({ ...BOM, molde: "b", rosto: ROSTO, borrar: [{ x: 300, y: 200, largura: 100, altura: 40 }] }, material);
    expect(naCabeca.ok).toBe(false);
    if (!naCabeca.ok) expect(naCabeca.motivos.join(" ")).toContain("encosta no rosto");

    const enorme = conferirTextoDoReel({ ...BOM, molde: "b", rosto: ROSTO, borrar: [{ x: 0, y: 500, largura: 608, altura: 580 }] }, material);
    expect(enorme.ok).toBe(false);
    if (!enorme.ok) expect(enorme.motivos.join(" ")).toContain("um terço");
  });

  it("o vídeo deitado continua com o corte que o Claude escolheu", () => {
    const material = materialDoCandidato(candidato(), PREPARO);
    const r = conferirTextoDoReel({ ...BOM, molde: "b", corte: { x: 100, y: 0, largura: 404, altura: 720 } }, material);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.texto.corte).toEqual({ x: 100, y: 0, largura: 404, altura: 720 });
  });

  it("vertical que embrulha um vídeo deitado fica no A, com o corte do meio", () => {
    const embrulho = {
      ...PREPARO,
      original: { largura: 720, altura: 1280, segundos: 28 },
      corte: { a: { x: 24, y: 540, largura: 672, altura: 358 }, b: null },
    };
    const r = conferirTextoDoReel(BOM, materialDoCandidato(candidato(), embrulho));
    expect(r.ok && r.texto.molde).toBe("a");
    expect(r.ok && r.texto.corte).toEqual(embrulho.corte.a);
  });

  it("vídeo horizontal pode ficar no A", () => {
    const r = conferirTextoDoReel(BOM, materialDoCandidato(candidato(), PREPARO));
    expect(r.ok && r.texto.molde).toBe("a");
  });
});

describe("o vídeo de canal em inglês, com a fala legendada", () => {
  const FALA = [
    { inicio: 10, fim: 14.5, texto: "We are not going to cut rates this year," },
    { inicio: 14.5, fim: 19, texto: "and inflation is still at 3%." },
    { inicio: 19, fim: 26, texto: "The labor market remains solid, President Trump said." },
    { inicio: 40, fim: 52, texto: "We will watch the data in December." },
  ];
  const PREPARO_DO_CANAL: PreparoDoReel = {
    ...PREPARO,
    original: { largura: 1920, altura: 1080, segundos: 240 },
    corte: { a: null, b: { x: 860, y: 150, largura: 360, altura: 640 }, q: { x: 700, y: 150, largura: 640, altura: 640 } },
    transcricao: FALA,
    idioma: "en",
  };
  function doCanal(): CandidatoDeReel {
    return {
      ...candidato(),
      fonte: "youtube",
      origemId: "abc",
      permalink: "https://www.youtube.com/watch?v=abc",
      autor: "Bloomberg Television",
      titulo: "Powell: no rate cut this year",
      legenda: "",
      metricas: { canal: { nome: "Bloomberg Television", idioma: "en", credito: "Bloomberg", id: null } },
      preparo: { ...PREPARO_DO_CANAL },
    };
  }
  const material = materialDoCandidato(doCanal(), PREPARO_DO_CANAL);
  const TEXTO = {
    molde: "b",
    rotulo: "Juros",
    categoria: "ECONOMIA",
    linhas: ["Powell descarta", "corte de juros"],
    destaque: 1,
    legenda: {
      gancho: "Powell disse que o Fed não vai cortar os juros neste ano e que a inflação ainda está em 3%.",
      paragrafos: [],
    },
    trechos: [
      { inicio: 10, fim: 26 },
      { inicio: 40, fim: 50 },
    ],
    legendas: [
      { inicio: 0, fim: 4.5, texto: "Não vamos cortar os juros este ano," },
      { inicio: 4.5, fim: 9, texto: "e a inflação ainda está em 3%." },
      { inicio: 16, fim: 26, texto: "Vamos olhar os dados em dezembro." },
    ],
  };

  it("o material leva a fala com tempo e o crédito do canal, e o prompt mostra os dois", async () => {
    expect(material.idioma).toBe("en");
    expect(material.credito).toBe("Bloomberg");
    const t = await abrirEscritaDoReel("p1", "2026-11-09", material, tarefasEmMemoria());
    expect(String(t.instrucao.user)).toContain("[10.0-14.5] We are not going to cut rates this year,");
    expect(String(t.instrucao.user)).toContain("Vídeo: Bloomberg");
    expect(String(t.instrucao.system)).toContain("trechos");
  });

  it("aceita trechos e legendas certos, no molde B, com o corte do quadrado quando pedido", () => {
    const r = conferirTextoDoReel({ ...TEXTO, enquadramento: "quadrado" }, material);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.texto.molde).toBe("b");
    expect(r.texto.trechos).toEqual(TEXTO.trechos);
    expect(r.texto.legendas).toHaveLength(3);
    expect(r.texto.enquadramento).toBe("quadrado");
    expect(r.texto.corte).toEqual(PREPARO_DO_CANAL.corte.q);
    // O número da manchete se ancora na fala transcrita.
    expect(r.texto.legenda).toContain("3%");
  });

  it("vídeo de canal pedido no molde A vai para o B", () => {
    const r = conferirTextoDoReel({ ...TEXTO, molde: "a" }, material);
    expect(r.ok && r.texto.molde).toBe("b");
    expect(r.ok && r.texto.corte).toEqual(PREPARO_DO_CANAL.corte.b);
  });

  it("em inglês, sem trechos ou sem legenda, pede reparo", () => {
    const r = conferirTextoDoReel({ ...TEXTO, trechos: undefined, legendas: undefined }, material);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivos.some((m) => m.startsWith("[TRECHO]"))).toBe(true);
    expect(r.motivos.some((m) => m.startsWith("[LEGENDA_PT]"))).toBe(true);
  });

  it("recusa trecho curto, longo, sobreposto, fora do vídeo ou sem fala", () => {
    const m = { original: material.original, transcricao: FALA, idioma: "en" as const };
    const legendas = TEXTO.legendas;
    expect(conferirTrechosELegendas({ trechos: [{ inicio: 10, fim: 19 }], legendas }, m).join(" ")).toContain("somam 9.0 s");
    expect(conferirTrechosELegendas({ trechos: [{ inicio: 10, fim: 60 }], legendas }, m).join(" ")).toContain("somam 50.0 s");
    expect(conferirTrechosELegendas({ trechos: [{ inicio: 10, fim: 26 }, { inicio: 20, fim: 30 }], legendas }, m).join(" ")).toContain("sem sobreposição");
    expect(conferirTrechosELegendas({ trechos: [{ inicio: 230, fim: 250 }], legendas }, m).join(" ")).toContain("passa do fim");
    expect(conferirTrechosELegendas({ trechos: [{ inicio: 26, fim: 40 }, { inicio: 40, fim: 46 }], legendas }, m).join(" ")).toContain("quase não tem fala");
    expect(conferirTrechosELegendas({ trechos: TEXTO.trechos, legendas }, m)).toEqual([]);
  });

  it("recusa legenda vazia, longa, sobreposta, com travessão ou depois do fim do Reel", () => {
    const m = { original: material.original, transcricao: FALA, idioma: "en" as const };
    const trechos = TEXTO.trechos;
    const motivos = (legendas: Array<{ inicio: number; fim: number; texto: string }>) => conferirTrechosELegendas({ trechos, legendas }, m).join(" ");
    expect(motivos([{ inicio: 0, fim: 2, texto: "  " }])).toContain("está vazia");
    expect(motivos([{ inicio: 0, fim: 2, texto: "um dois três quatro cinco seis sete oito nove" }])).toContain("palavras");
    expect(motivos([{ inicio: 0, fim: 3, texto: "um" }, { inicio: 2, fim: 4, texto: "dois" }])).toContain("antes de a 1 terminar");
    expect(motivos([{ inicio: 0, fim: 2, texto: "juros \u2014 inflação" }])).toContain("travessão");
    expect(motivos([{ inicio: 20, fim: 30, texto: "fim" }])).toContain("depois do fim do Reel");
  });

  it("o laço grava trechos e legendas no candidato", async () => {
    const tarefas = tarefasEmMemoria();
    const candidatos = candidatosEmMemoria([doCanal()]);
    const t = await abrirEscritaDoReel("p1", "2026-11-09", material, tarefas);
    const r = await entregarEscritaDoReel(t, TEXTO, "claude", { tarefas, candidatos });
    expect(r.desfecho).toBe("pronto");
    expect(candidatos.todos[0].texto?.trechos).toEqual(TEXTO.trechos);
    expect(candidatos.todos[0].texto?.legendas?.[0].texto).toBe("Não vamos cortar os juros este ano,");
  });
});

describe("a escala da folha (12/12/2026)", () => {
  it("diz o fator, a célula da grade e o segundo de cada quadro, no vídeo do Trump", async () => {
    const { escalaDaFolha } = await import("./tarefa");
    const t = escalaDaFolha({ largura: 608, altura: 1080, segundos: 36 });
    // A folha mostra 360 px: medir nela e mandar sem multiplicar dava o rosto 1,7 vez menor.
    expect(t).toContain("Multiplique o que medir na folha por 1.69");
    expect(t).toContain("cada célula tem 61 px de largura e 108 px de altura");
    expect(t).toContain("1≈0s, 2≈6s, 3≈12s, 4≈18s, 5≈24s, 6≈30s");
  });

});
