import { describe, expect, it } from "vitest";
import { caixasNoReel, cadeiaDoVideoB, filtroDoApagar, filtroDoMoldeB, filtroDosTrechos, filtroDoVideo, lerCorte, lerTrechos, linhasDoTexto, TOPO_DA_LEGENDA } from "./montar-reel";

describe("o vídeo em pé (10/11/2026)", () => {
  it("a marca de terceiro é apagada no quadro antes do encaixe", () => {
    const apagar = [{ x: 367, y: 22, largura: 106, altura: 143 }];
    expect(filtroDoApagar(apagar)).toBe("delogo=x=367:y=22:w=106:h=143,");
    expect(filtroDoApagar(undefined)).toBe("");
    expect(cadeiaDoVideoB(null, "cheio", apagar)).toBe(`[0:v]delogo=x=367:y=22:w=106:h=143,${filtroDoVideo(null, 1080, 1920)}[v]`);
    expect(cadeiaDoVideoB(null, "cheio")).toBe(`[0:v]${filtroDoVideo(null, 1080, 1920)}[v]`);
  });
});

describe("montar-reel", () => {
  it("o corte é x:y:largura:altura, e torto é recusado", () => {
    expect(lerCorte("0:385:720:390")).toEqual({ x: 0, y: 385, largura: 720, altura: 390 });
    expect(lerCorte(undefined)).toBeNull();
    expect(() => lerCorte("1:2:3")).toThrow();
    expect(() => lerCorte("a:b:c:d")).toThrow();
  });

  it("a linha entre asteriscos é a do destaque", () => {
    expect(linhasDoTexto("UM| *DOIS* |TRÊS")).toEqual([
      { texto: "UM", destaque: false },
      { texto: "DOIS", destaque: true },
      { texto: "TRÊS", destaque: false },
    ]);
  });

  it("o filtro corta antes e depois preenche o quadro sem distorcer", () => {
    expect(filtroDoVideo({ x: 0, y: 385, largura: 720, altura: 390 }, 992, 537)).toBe(
      "crop=720:390:0:385,scale=992:537:force_original_aspect_ratio=increase,crop=992:537,setsar=1",
    );
    expect(filtroDoVideo(null, 1080, 1920)).toBe("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1");
  });

  it("os trechos são cortados e colados em ordem, com o áudio de cada um", () => {
    expect(filtroDosTrechos([{ inicio: 12.5, fim: 30 }, { inicio: 41, fim: 55.25 }], true)).toBe(
      "[0:v]trim=start=12.5:end=30,setpts=PTS-STARTPTS[v0];[0:a]atrim=start=12.5:end=30,asetpts=PTS-STARTPTS[a0];" +
        "[0:v]trim=start=41:end=55.25,setpts=PTS-STARTPTS[v1];[0:a]atrim=start=41:end=55.25,asetpts=PTS-STARTPTS[a1];" +
        "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]",
    );
    expect(filtroDosTrechos([{ inicio: 0, fim: 20 }], false)).toBe("[0:v]trim=start=0:end=20,setpts=PTS-STARTPTS[v0];[v0]concat=n=1:v=1:a=0[v]");
    expect(lerTrechos("12.5-30,41-55")).toEqual([{ inicio: 12.5, fim: 30 }, { inicio: 41, fim: 55 }]);
    expect(lerTrechos(undefined)).toBeUndefined();
    expect(() => lerTrechos("30-12")).toThrow();
  });

  it("o quadrado é o vídeo 1:1 em y 300 sobre ele mesmo desfocado", () => {
    const c = cadeiaDoVideoB({ x: 460, y: 120, largura: 400, altura: 400 }, "quadrado");
    expect(c.startsWith("[0:v]crop=400:400:460:120,split=2[f0][q0];")).toBe(true);
    expect(c).toContain("gblur=");
    expect(c).toContain("scale=1080:1080");
    expect(c.endsWith("[f][q]overlay=0:300[v]")).toBe(true);
    expect(cadeiaDoVideoB(null)).toBe(`[0:v]${filtroDoVideo(null, 1080, 1920)}[v]`);
  });

  it("cada legenda entra no seu tempo, abaixo da manchete e depois mais alta", () => {
    const f = filtroDoMoldeB({
      corte: null,
      segundosDaManchete: 4,
      legendas: [
        { inicio: 0, fim: 1.9, texto: "Criado em Washington," },
        { inicio: 2.4, fim: 6.2, texto: "ele estudou em Princeton." },
      ],
    });
    expect(TOPO_DA_LEGENDA).toEqual({ comManchete: 1480, depois: 1450 });
    expect(f).toContain("fade=t=out:st=3.5:d=0.5:alpha=1");
    expect(f).toContain("[s0][3:v]overlay=x=0:y='if(lt(t,4),1480,1450)':eval=frame:enable='between(t,0,1.9)':shortest=1[s1]");
    expect(f).toContain("[s1][4:v]overlay=x=0:y='if(lt(t,4),1480,1450)':eval=frame:enable='between(t,2.4,6.2)':shortest=1[s2]");
    expect(f.endsWith("[s2]null[s]")).toBe(true);
    // Sem legenda, o molde B de sempre.
    expect(filtroDoMoldeB({ corte: null, segundosDaManchete: 4 }).endsWith("[b][m]overlay=0:0:shortest=1[s0];[s0]null[s]")).toBe(true);
  });
});

describe("o desfoque de texto de terceiro (12/12/2026)", () => {
  it("cada caixa vira crop, gblur e overlay antes do corte, e a cadeia continua da última", () => {
    const f = cadeiaDoVideoB({ x: 116, y: 0, largura: 436, altura: 778 }, "cheio", [], [
      { x: 48, y: 602, largura: 444, altura: 164, intervalos: [[0, 6]] },
      { x: 48, y: 758, largura: 512, altura: 124 },
    ]);
    expect(f).toContain("[0:v]split=3[c0][r0][r1]");
    expect(f).toContain("[r0]crop=444:164:48:602,gblur=sigma=28[g0]");
    expect(f).toContain("[c0][g0]overlay=48:602:enable='between(t,0,6)'[c1]");
    expect(f).toContain("[c1][g1]overlay=48:758[c2]");
    expect(f).toContain("[c2]crop=436:778:116:0,scale=1080:1920");
  });

  it("sem caixa, a cadeia é a de antes", () => {
    expect(cadeiaDoVideoB(null, "cheio", [])).toBe(`[0:v]${filtroDoVideo(null, 1080, 1920)}[v]`);
  });

  it("o horário da caixa passa do vídeo original para o Reel, pelos trechos colados", () => {
    const trechos = [
      { inicio: 10, fim: 20 },
      { inicio: 30, fim: 40 },
    ];
    const r = caixasNoReel([{ x: 0, y: 0, largura: 10, altura: 10, inicio: 15, fim: 35 }], trechos);
    expect(r[0].intervalos).toEqual([
      [5, 10],
      [10, 15],
    ]);
    // Fora de todos os trechos, a caixa some; sem horário, vale o Reel inteiro.
    expect(caixasNoReel([{ x: 0, y: 0, largura: 10, altura: 10, inicio: 21, fim: 29 }], trechos)).toEqual([]);
    expect(caixasNoReel([{ x: 0, y: 0, largura: 10, altura: 10 }], trechos)[0].intervalos).toBeUndefined();
  });
});
