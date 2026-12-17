import { describe, expect, it } from "vitest";
import type { Classificacao } from "@/lib/server/editorial/classificador";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import type { Project } from "@/lib/server/projects";
import type { AssetVisual } from "@/lib/server/visual/tipos";
import { tarefasEmMemoria } from "../tarefas-store";
import { modeloDoClaude, PedidoAoClaude } from "../newsletter/fluxo";
import { proximoPassoDoDia, type DepsDoDiretor } from "./diretor";
import { conferenteQueAnota, resultadoDaEscolha, type MaterialDaFoto } from "./fotos";
import { pacoteDaEntrega } from "./pacotes";
import { conferirPlano, motivosDeAssuntoRepetido, minimoDeReelsDeVideo, reelsDeVideoDoDia, tetoDeCarrosseisDoDia, minimoDoInstagram, politicaBrasileira, tetoDeCarrosseis, veiculosLexicos, type MaterialDoPlano } from "./plano";
import { itensEditados } from "./plano-na-fila";
import { planosEmMemoria, PLANO_VAZIO } from "./plano-store";
import { linhasDaTriagem, preFiltrar, type Coletada } from "./triagem";
import { ehPrioritaria, fontesPrioritarias } from "./fontes-prioritarias";

const AGORA = Date.parse("2026-10-29T15:00:00Z");

function coletada(extra: Partial<Coletada>): Coletada {
  return { storyId: "s", url: "https://a.com/1", title: "Trump anuncia tarifa sobre o aço", summary: "", sourceDomain: "a.com", status: "collected", publishedAt: "2026-10-29T12:00:00Z", ...extra };
}

/** Um briefing válido para qualquer id: estes testes não são sobre o briefing (11/12/2026) nem sobre a ponte (12/12/2026, a prova está no resumo e no título dos vídeos da fixture). */
const QUALQUER_ANGULO = new Proxy({} as Record<string, { fato: string; interessa: string; pergunta: string; ponte: "custo_de_vida"; prova: string }>, {
  get: () => ({ fato: "A empresa anunciou um corte de 10% nos preços hoje", interessa: "o brasileiro que trabalha lá paga menos no mercado e no aluguel", pergunta: "nenhuma", ponte: "custo_de_vida" as const, prova: "preços" }),
  has: () => true,
});

describe("a triagem", () => {
  it("pré-filtra: janela, agregador, já classificada e título repetido", () => {
    const r = preFiltrar(
      [
        coletada({ storyId: "1", url: "https://a.com/1" }),
        coletada({ storyId: "2", url: "https://b.com/2", sourceDomain: "b.com" }), // mesmo título
        coletada({ storyId: "3", url: "https://news.google.com/x", sourceDomain: "news.google.com", title: "Outra notícia qualquer aqui" }),
        coletada({ storyId: "4", url: "https://c.com/4", title: "Notícia antiga demais para hoje", publishedAt: "2026-10-27T10:00:00Z" }),
        coletada({ storyId: "5", url: "https://d.com/5", title: "Já classificada antes pelo Claude" }),
      ],
      new Set(["https://d.com/5"]),
      { agoraMs: AGORA },
    );
    expect(r.map((c) => c.storyId)).toEqual(["1"]);
  });

  it("põe a fonte prioritária na frente do corte e fica com a versão dela no título repetido", () => {
    const lista = fontesPrioritarias({ settings: { fontes_prioritarias: ["https://www.notjournal.com.br/"] } });
    const r = preFiltrar(
      [
        coletada({ storyId: "novo", url: "https://a.com/n", title: "Fed mantém os juros nesta quarta", publishedAt: "2026-10-29T14:00:00Z" }),
        coletada({ storyId: "nj", url: "https://notjournal.com.br/x", sourceDomain: "www.notjournal.com.br", title: "Fed mantém os juros nesta quarta", publishedAt: "2026-10-29T09:00:00Z" }),
        coletada({ storyId: "outro", url: "https://b.com/o", sourceDomain: "b.com", title: "Casa Branca anuncia outra coisa", publishedAt: "2026-10-29T13:00:00Z" }),
      ],
      new Set(),
      { agoraMs: AGORA, teto: 1, prioritaria: (d) => ehPrioritaria(d, lista) },
    );
    expect(r.map((c) => c.storyId)).toEqual(["nj"]);
    expect(ehPrioritaria("notjournal.com", lista)).toBe(false);
  });

  it("alterna as fontes prioritárias: a de peso maior não ocupa a triagem sozinha", () => {
    const peso = (d: string | null) => (d === "bloomberg.com" ? 2 : d === "reuters.com" ? 1 : 0);
    const bb = Array.from({ length: 6 }, (_, i) =>
      coletada({ storyId: `b${i}`, url: `https://bloomberg.com/${i}`, sourceDomain: "bloomberg.com", title: ["Tesla corta preços", "Apple lança chip", "Fed sobe juros", "Nvidia compra rival", "Petróleo dispara", "Boeing atrasa avião"][i] }),
    );
    const rt = Array.from({ length: 2 }, (_, i) =>
      coletada({ storyId: `r${i}`, url: `https://reuters.com/${i}`, sourceDomain: "reuters.com", title: ["Senado aprova orçamento", "Suprema Corte julga tarifas"][i] }),
    );
    const outra = coletada({ storyId: "o", url: "https://c.com/o", sourceDomain: "c.com", title: "Outra fonte conta outra coisa" });
    const r = preFiltrar([...bb, ...rt, outra], new Set(), { agoraMs: AGORA, teto: 6, prioritaria: peso });
    expect(r.map((c) => c.storyId)).toEqual(["b0", "r0", "b1", "r1", "o", "b2"]);
    const todas = preFiltrar([...bb, ...rt, outra], new Set(), { agoraMs: AGORA, prioritaria: peso });
    expect(todas.map((c) => c.storyId)).toContain("o");
  });

  it("com o calor, o fato que mais veículos contam entra no corte antes do mais novo", () => {
    const lista = [
      coletada({ storyId: "novo", url: "https://a.com/n", title: "Prefeitura troca lâmpadas da praça", publishedAt: "2026-10-29T14:30:00Z" }),
      coletada({ storyId: "quente", url: "https://b.com/q", sourceDomain: "b.com", title: "Elon Musk processa a OpenAI de novo", publishedAt: "2026-10-29T08:00:00Z" }),
    ];
    const doDia = [
      ...lista.map((c) => ({ titulo: c.title, dominio: c.sourceDomain ?? "" })),
      { titulo: "Elon Musk volta a processar a empresa", dominio: "c.com" },
      { titulo: "Empresa é processada por Elon Musk", dominio: "d.com" },
    ];
    const calor = (c: Coletada) => veiculosLexicos(c.title, doDia);
    expect(preFiltrar(lista, new Set(), { agoraMs: AGORA, teto: 1 }).map((c) => c.storyId)).toEqual(["novo"]);
    expect(preFiltrar(lista, new Set(), { agoraMs: AGORA, teto: 1, calor }).map((c) => c.storyId)).toEqual(["quente"]);
  });

  it("aplica a regra de decisão da esteira e aponta o que faltou classificar", () => {
    const base = { pais: "EUA", imigracao: false, leitura: "oportunidade", eixo: "economia", natureza: "outro", relevancia: 8, atores: ["Trump"], lugares: [], acontecimento: ["tarifa"], justificativa: "" };
    const r = linhasDaTriagem(
      {
        lote: 1,
        pautas: [
          { id: "a", titulo: "Trump anuncia tarifa", descricao: "", fonte: "x.com", url: "https://x.com/a", publicadoEm: "2026-10-29T12:00:00Z", dominio: "x.com" },
          { id: "b", titulo: "Visto novo", descricao: "", fonte: "x.com", url: "https://x.com/b", publicadoEm: "2026-10-29T12:00:00Z", dominio: "x.com" },
          { id: "c", titulo: "Sem resposta", descricao: "", fonte: "x.com", url: "https://x.com/c", publicadoEm: "2026-10-29T12:00:00Z", dominio: "x.com" },
        ],
      },
      [
        { ...base, id: "a" } as unknown as Classificacao,
        { ...base, id: "b", imigracao: true, eixo: "imigracao", relevancia: 0 } as unknown as Classificacao,
      ],
      { settings: {} },
      {},
    );
    expect(r.faltando).toEqual(["c"]);
    expect(r.linhas.find((l) => l.storyId === "a")?.status).toBe("approved");
    expect(r.linhas.find((l) => l.storyId === "b")?.status).toBe("rejected");
    expect(r.aprovadas).toBe(1);
  });
});

describe("o plano", () => {
  const material: MaterialDoPlano = {
    data: "2026-10-29",
    volumes: { newsletter: { minimo: 2, maximo: 4 }, artigos: 3, instagram: 10 },
    pautas: ["p1", "p2", "p3"].map((storyId) => ({ storyId, titulo: storyId, fonte: null, publicadoEm: null, eixo: null, pais: null, relevancia: 8, veiculos: 1, resumo: "corte nos preços", famoso: true })),
    reels: [{ id: "r1", fonte: "instagram", autor: "x", titulo: "t preços", nota: 50, link: null }],
    jaUsadas: { newsletter: [], artigos: [], instagram: ["p3"] },
  };
  const bom = {
    ...PLANO_VAZIO,
    newsletter: ["p1", "p2"],
    artigos: ["p1"],
    posts: ["p1", "p2"],
    reels: ["r1"],
    porque: { p1: "quente", p2: "visual", r1: "vídeo forte" },
    angulos: QUALQUER_ANGULO,
    cenas: { p1: { consulta: "steel factory", objeto: "fábrica" }, p2: { consulta: "white house", objeto: "Casa Branca" } },
    formatos: { p1: "reel" as const, p2: "carrossel" as const },
  };

  it("passa quando respeita volume, pool, cena e porquê", () => {
    expect(conferirPlano(bom, material)).toEqual([]);
  });

  it("newsletter e portal não ficam vazios quando o dia tem poucos posts (10/12/2026)", () => {
    const soVideo = { ...bom, newsletter: [], artigos: [], posts: [], formatos: {}, porque: { r1: "vídeo forte", instagram: "só havia um vídeo bom hoje" } };
    const motivos = conferirPlano(soVideo, material);
    expect(motivos.some((m) => m.startsWith("a newsletter sai com 0"))).toBe(true);
    expect(motivos.some((m) => m.startsWith("o portal sai sem matéria"))).toBe(true);
  });

  it("no máximo 2 posts sobre o mesmo assunto (10/12/2026)", () => {
    const titulos = [
      { id: "a", titulo: "Fed sobe os juros dos EUA mesmo com e-mails da Casa Branca" },
      { id: "b", titulo: "Dólar sobe depois que o Fed aumenta os juros" },
      { id: "c", titulo: "Trump diz que Warsh, presidente do Fed, não quer enfrentar o conselho" },
      { id: "d", titulo: "Trump prorroga trégua comercial com a China" },
    ];
    const motivos = motivosDeAssuntoRepetido(titulos);
    expect(motivos).toHaveLength(1);
    expect(motivos[0]).toContain('"fed"');
    expect(motivosDeAssuntoRepetido(titulos.slice(1))).toEqual([]);
  });

  it("a pauta FRIA no post precisa do porque explícito (10/12/2026)", () => {
    const fria = { ...material, pautas: material.pautas.map((p) => ({ ...p, famoso: false })) };
    expect(conferirPlano(bom, fria).filter((m) => m.includes("é FRIA"))).toHaveLength(2);
    const explicito = { ...bom, porque: { ...bom.porque, p1: "FRIA: só sobrou ela de economia hoje", p2: "FRIA: a única de política americana" } };
    expect(conferirPlano(explicito, fria).filter((m) => m.includes("é FRIA"))).toEqual([]);
  });

  it("vídeo primeiro: com vídeo sugerido, o dia leva Reel de vídeo (09/11/2026)", () => {
    expect(minimoDeReelsDeVideo(0, 5)).toBe(0);
    expect(minimoDeReelsDeVideo(1, 5)).toBe(1);
    expect(minimoDeReelsDeVideo(6, 5)).toBe(3);
    expect(minimoDeReelsDeVideo(6, 2)).toBe(1);
    const semVideo = conferirPlano({ ...bom, reels: [] }, material);
    expect(semVideo.some((m) => m.startsWith("reels:") && m.includes("pelo menos 1"))).toBe(true);
    expect(conferirPlano(bom, material)).toEqual([]);
  });

  it("sem vídeo que sirva, o plano diz por quê e passa (10/11/2026: não completa com vídeo velho)", () => {
    const comMotivo = { ...bom, reels: [], porque: { ...bom.porque, reels: "o único vídeo é de 28/10 e o fato já saiu no perfil" } };
    expect(conferirPlano(comMotivo, material)).toEqual([]);
    const motivoVazio = { ...bom, reels: [], porque: { ...bom.porque, reels: "não" } };
    expect(conferirPlano(motivoVazio, material).some((m) => m.startsWith("reels:"))).toBe(true);
  });

  it("o post sai em carrossel (ou reel, lido como carrossel), sem teto (09/12/2026)", () => {
    const tres = {
      ...bom,
      posts: ["p1", "p2", "p4"],
      porque: { ...bom.porque, p4: "x" },
      cenas: { ...bom.cenas, p4: { consulta: "x y", objeto: "" } },
    };
    const m = { ...material, volumes: { ...material.volumes, instagram: 15 }, pautas: [...material.pautas, { ...material.pautas[0], storyId: "p4", titulo: "p4" }] };
    const semFormato = conferirPlano({ ...tres, formatos: { p1: "reel" } }, m);
    expect(semFormato.some((x) => x.includes("falta o formato do post p2"))).toBe(true);
    const comEstatico = conferirPlano({ ...tres, formatos: { p1: "reel", p2: "reel", p4: "estatico" } }, m);
    expect(comEstatico.some((x) => x.includes('p4 está em "estatico"'))).toBe(true);
    expect(conferirPlano({ ...tres, formatos: { p1: "carrossel", p2: "carrossel", p4: "carrossel" } }, m)).toEqual([]);
    expect(conferirPlano({ ...tres, formatos: { p1: "carrossel", p2: "reel", p4: "reel" } }, m)).toEqual([]);
    expect(conferirPlano({ ...tres, formatos: { p1: "reel", p2: "reel", p4: "reel" } }, m)).toEqual([]);
  });

  it("metade Reel de vídeo e metade carrossel (14/12/2026); o carrossel NÃO passa do teto", () => {
    expect(reelsDeVideoDoDia(12)).toBe(6);
    expect(reelsDeVideoDoDia(5)).toBe(3);
    expect(minimoDeReelsDeVideo(30, 12)).toBe(6);
    expect(minimoDeReelsDeVideo(4, 12)).toBe(4);
    expect(tetoDeCarrosseisDoDia(12, 6)).toBe(6);
    expect(tetoDeCarrosseisDoDia(12, 2)).toBe(6);
    const m = { ...material, volumes: { ...material.volumes, instagram: 3 }, reels: ["r1", "r2", "r3", "r4"].map((id) => ({ ...material.reels[0], id })) };
    const muitoCarrossel = conferirPlano({ ...bom, reels: ["r1"], porque: { ...bom.porque, reels: "os outros vídeos são de fatos que já saíram" } }, m);
    expect(muitoCarrossel.some((x) => x.startsWith("posts:") && x.includes("cabem 1"))).toBe(true);
    const comVideo = conferirPlano({ ...bom, posts: ["p1", "p2"], reels: ["r1", "r2", "r3", "r4"], porque: { ...bom.porque, r2: "x", r3: "x", r4: "x" } }, m);
    expect(comVideo.some((x) => x.startsWith("posts:") && x.includes("cabem 1"))).toBe(true);
  });

  it("o teto de carrossel é 20% das peças, nunca menos de 1", () => {
    expect(tetoDeCarrosseis(0)).toBe(0);
    expect(tetoDeCarrosseis(3)).toBe(1);
    expect(tetoDeCarrosseis(5)).toBe(1);
    expect(tetoDeCarrosseis(22)).toBe(4);
  });

  it("política brasileira pesa contra, salvo dinheiro ou acordo com os EUA (09/12/2026)", () => {
    expect(politicaBrasileira("Flávio Bolsonaro discursa em evento conservador nos EUA")).toBe(true);
    expect(politicaBrasileira("STF decide sobre eleição de 2026")).toBe(true);
    expect(politicaBrasileira("Lula e Trump fecham acordo e tarifa sobre o café cai")).toBe(false);
    expect(politicaBrasileira("Nvidia anuncia fábrica nos EUA")).toBe(false);
    expect(politicaBrasileira("Senado dos EUA aprova orçamento")).toBe(false);
  });

  it("o Instagram leva o dia inteiro da cadência quando há pauta e vídeo para isso (10/11/2026)", () => {
    expect(minimoDoInstagram(material)).toBe(3);
    const curto = conferirPlano({ ...bom, posts: ["p1"] }, material);
    expect(curto.some((x) => x.includes("o Instagram leva 3 peças hoje"))).toBe(true);
    const comMotivo = { ...bom, posts: ["p1"], formatos: { p1: "reel" as const }, porque: { ...bom.porque, instagram: "a outra pauta já saiu no perfil por outro veículo" } };
    expect(conferirPlano(comMotivo, material)).toEqual([]);
  });

  it("recusa volume, pauta de fora, repetida no canal e cena faltando", () => {
    const m = conferirPlano({ ...bom, newsletter: ["p1"], posts: ["p2", "p3", "zz"], cenas: {} }, material);
    expect(m.join(" ")).toContain("newsletter leva de 2 a 4");
    expect(m.join(" ")).toContain("zz não está entre as pautas aprovadas");
    expect(m.join(" ")).toContain("p3 já saiu neste canal");
    expect(m.join(" ")).toContain("falta a busca da foto");
  });

  it("recusa a mesma notícia de duas fontes no mesmo canal", () => {
    const comRepetida: MaterialDoPlano = {
      ...material,
      pautas: [...material.pautas, { ...material.pautas[0], storyId: "p1b" }],
    };
    const m = conferirPlano({ ...bom, artigos: ["p1", "p1b"], cenas: { ...bom.cenas, p1b: { consulta: "x y", objeto: "" } }, porque: { ...bom.porque, p1b: "x" } }, comRepetida);
    expect(m.join(" ")).toContain("mesmo título");
  });

  it("conta veículos pelos nomes em comum", () => {
    const n = veiculosLexicos("Trump anuncia tarifa contra a China", [
      { titulo: "China responde a Trump", dominio: "a.com" },
      { titulo: "Trump fala de tarifas", dominio: "b.com" },
      { titulo: "Lula viaja", dominio: "c.com" },
    ]);
    expect(n).toBe(1);
  });

  it("no painel o dono só tira item, não põe pauta nova", () => {
    const tirado = itensEditados(bom, JSON.stringify({ ...bom, posts: [] }));
    expect(tirado.posts).toEqual([]);
    expect(tirado.cenas).toEqual(bom.cenas);
    expect(() => itensEditados(bom, JSON.stringify({ ...bom, posts: ["p2", "novo"] }))).toThrow(/só dá para tirar/);
  });

  it("tirar um vídeo no painel não apaga os extras (10/11/2026: sumiram Anthropic e Ring)", () => {
    const comExtras = { ...bom, extras: ["link1", "link2"], formatos: { ...bom.formatos, link1: "reel" as const, link2: "estatico" as const } };
    const semExtrasNoTexto = { ...bom, reels: [] } as Record<string, unknown>;
    const tirado = itensEditados(comExtras, JSON.stringify(semExtrasNoTexto));
    expect(tirado.reels).toEqual([]);
    expect(tirado.extras).toEqual(["link1", "link2"]);
    expect(tirado.formatos?.link2).toBe("estatico");
    const tiraUm = itensEditados(comExtras, JSON.stringify({ ...comExtras, extras: ["link2", "inventado"] }));
    expect(tiraUm.extras).toEqual(["link2"]);
  });
});

describe("a foto e o pacote", () => {
  it("o conferente anota e não aprova nada", async () => {
    const { conferente, anotadas } = conferenteQueAnota();
    const v = await conferente({ imageUrl: "https://x/1.jpg" } as AssetVisual, { titulo: "t", papel: "cena" });
    await conferente({ imageUrl: "https://x/1.jpg" } as AssetVisual, { titulo: "t" });
    expect(v.aprovada).toBe(false);
    expect(anotadas).toHaveLength(1);
    expect(anotadas[0].papel).toBe("cena");
  });

  it("a escolha vira resultado, e a confiança baixa é recusa", () => {
    const material: MaterialDaFoto = {
      storyId: "s1", titulo: "t", resumo: "", categoria: "economia",
      candidatas: [{ indice: 0, papel: "assunto", imageUrl: "https://x/1.jpg", previa: "https://x/1.jpg", fonte: "commons", credito: "Foto: X" }],
      assets: [{ imageUrl: "https://x/1.jpg", attribution: "Foto: X" } as AssetVisual],
    };
    const ok = resultadoDaEscolha(material, { escolha: 0, descricao: "a fachada do Fed", confianca: 90 });
    expect(ok.ok && ok.resultado.status).toBe("SELECTED");
    const baixa = resultadoDaEscolha(material, { escolha: 0, descricao: "?", confianca: 40 });
    expect(baixa.ok && baixa.resultado.status).toBe("NO_VALID_IMAGE");
    const nenhuma = resultadoDaEscolha(material, { escolha: null, descricao: "nenhuma serve", confianca: 0 });
    expect(nenhuma.ok && nenhuma.resultado.asset).toBeNull();
  });

  it("o pacote exige fato e só guarda citação que está no texto", () => {
    const material = { storyId: "s1", titulo: "t", url: "https://x", texto: 'O Fed manteve os juros. "Vamos esperar mais dados", disse Powell.' };
    expect(pacoteDaEntrega({ verified_facts: [] }, material).ok).toBe(false);
    const r = pacoteDaEntrega(
      {
        verified_facts: ["O Fed manteve os juros."],
        citacoes: [
          { autor: "Powell", original: "Vamos esperar mais dados", traducao: "Vamos esperar mais dados" },
          { autor: "Powell", original: "Isto nunca foi dito por ninguém aqui", traducao: "x" },
        ],
      },
      material,
    );
    expect(r.ok && r.pacote.citacoes?.length).toBe(1);
  });
});

describe("a newsletter pelas respostas guardadas", () => {
  it("pede o que falta e responde o que já foi entregue", async () => {
    const respostas = new Map<string, unknown>();
    const modelo = modeloDoClaude("2026-10-29", respostas);
    const mensagens = [
      { role: "system" as const, content: "S" },
      { role: "user" as const, content: "U" },
    ];
    let pedido: PedidoAoClaude | null = null;
    try {
      await modelo.json("redacao", mensagens);
    } catch (e) {
      pedido = e as PedidoAoClaude;
    }
    expect(pedido).toBeInstanceOf(PedidoAoClaude);
    expect(pedido!.tipo).toBe("escrever_newsletter");
    respostas.set(pedido!.chave, { subject: "x" });
    const r = await modelo.json<{ subject: string }>("redacao", mensagens);
    expect(r.data.subject).toBe("x");
  });
});

describe("o diretor do dia", () => {
  const projeto = { id: "p1", slug: "teste", timezone: "America/Sao_Paulo", settings: {} } as unknown as Project;
  const candidata = { storyId: "s1", title: "Trump e o aço", factualPackage: null, id: "c1", projectId: "p1" } as unknown as CandidataPersistida;

  function deps() {
    const tarefas = tarefasEmMemoria();
    const planos = planosEmMemoria();
    const fotos = new Map<string, unknown>();
    const d: DepsDoDiretor = {
      tarefas,
      planos,
      abrirTriagem: async (p, data) => [await tarefas.abrir({ projectId: p.id, editionDate: data, tipo: "classificar", chave: "triagem-1", instrucao: {}, material: {}, esquema: {} })],
      abrirPlano: async (p, plano) => tarefas.abrir({ projectId: p.id, editionDate: plano.data, tipo: "propor_plano", chave: `plano-${plano.data}`, instrucao: {}, material: { planoId: plano.id }, esquema: {} }),
      abrirComplemento: async () => null,
      pecasDoInstagram: async () => 5,
      candidatas: async () => new Map([["s1", candidata]]),
      foto: async (_p, id) => (fotos.get(id) as never) ?? null,
      abrirFoto: async (p, plano, c) => tarefas.abrir({ projectId: p.id, editionDate: plano.data, tipo: "escolher_foto", chave: c.storyId, instrucao: {}, material: {}, esquema: {} }),
      abrirPacote: async (p, data, c) => tarefas.abrir({ projectId: p.id, editionDate: data, tipo: "extrair_pacote", chave: c.storyId, instrucao: {}, material: {}, esquema: {} }),
      reels: async () => [],
      escolherReel: async () => true,
      verificarPeloPlano: async () => {},
      postAgendado: async () => false,
      iniciarPost: async (p, data, id) => tarefas.abrir({ projectId: p.id, editionDate: data, tipo: "escrever_post", chave: id, instrucao: {}, material: {}, esquema: {} }),
      agendarPost: async () => ({ ok: true }),
      artigoGravado: async () => false,
      iniciarArtigo: async () => ({ erro: "sem" }),
      newsletterGravada: async () => false,
      avancarNewsletter: async () => ({ pronta: true }),
    };
    return { d, tarefas, planos, fotos };
  }

  it("triagem cancelada não conta: o dia refeito abre uma triagem nova", async () => {
    const { d, tarefas } = deps();
    const velha = await tarefas.abrir({ projectId: "p1", editionDate: "2026-10-28", tipo: "classificar", chave: "triagem-1#descartado", instrucao: {}, material: {}, esquema: {} });
    await tarefas.entregar(velha.id, {}, "claude");
    await tarefas.cancelar(velha.id, ["dia refeito"]);
    const passo = await proximoPassoDoDia(projeto, "2026-10-28", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("classificar");
    expect(passo.tipo === "tarefa" && passo.tarefa.chave).toBe("triagem-1");
  });

  it("vai da triagem ao plano, espera o dono, prepara e produz", async () => {
    const { d, tarefas, planos, fotos } = deps();
    let passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("classificar");
    await tarefas.entregar((passo as { tarefa: { id: string } }).tarefa.id, {}, "claude");

    passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("propor_plano");
    // A entrega do plano o põe na fila: aqui, à mão.
    const plano = await planos.doDia("p1", "2026-10-29");
    await tarefas.entregar((passo as { tarefa: { id: string } }).tarefa.id, {}, "claude");
    await planos.atualizar(plano.id, { estado: "aguardando", etapa: "aguardando_aprovacao", itens: { ...PLANO_VAZIO, posts: ["s1"] } });

    passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo).toBe("aguardar");

    // O dono aprova no painel: o despacho muda o estado e a etapa.
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "preparo" });
    passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("escolher_foto");
    await tarefas.entregar((passo as { tarefa: { id: string } }).tarefa.id, {}, "claude");
    fotos.set("s1", { status: "SELECTED" });

    passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("extrair_pacote");
    await tarefas.entregar((passo as { tarefa: { id: string } }).tarefa.id, {}, "claude");
    (candidata as { factualPackage: unknown }).factualPackage = { verified_facts: ["x"] };

    passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("escrever_post");
    await tarefas.entregar((passo as { tarefa: { id: string } }).tarefa.id, { pronto: { em: "x" } }, "claude");

    passo = await proximoPassoDoDia(projeto, "2026-10-29", d);
    expect(passo.tipo).toBe("pronto");
  });

  it("com o coletor buscando a foto, prepara o pacote e espera, sem abrir a foto (04/12/2026)", async () => {
    const { d, tarefas, planos } = deps();
    const plano = await planos.doDia("p1", "2026-12-04");
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "preparo", itens: { ...PLANO_VAZIO, posts: ["s1"] } });
    (candidata as { factualPackage: unknown }).factualPackage = null;
    let chegando = true;
    const comColetor = { ...d, fotoChegando: async () => chegando };

    let passo = await proximoPassoDoDia(projeto, "2026-12-04", comColetor);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("extrair_pacote");
    await tarefas.entregar((passo as { tarefa: { id: string } }).tarefa.id, {}, "claude");
    (candidata as { factualPackage: unknown }).factualPackage = { verified_facts: ["x"] };

    passo = await proximoPassoDoDia(projeto, "2026-12-04", comColetor);
    expect(passo.tipo).toBe("aguardar");
    expect(passo.tipo === "aguardar" && passo.motivo).toContain("coletor");

    chegando = false;
    passo = await proximoPassoDoDia(projeto, "2026-12-04", comColetor);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("escolher_foto");
  });

  it("o post descartado só por falta de verificação volta ao Claude", async () => {
    const { d, tarefas, planos, fotos } = deps();
    const plano = await planos.doDia("p1", "2026-10-30");
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "producao", itens: { ...PLANO_VAZIO, posts: ["s1"] } });
    fotos.set("s1", { status: "SELECTED" });
    (candidata as { factualPackage: unknown }).factualPackage = { verified_facts: ["x"] };
    const t = await tarefas.abrir({ projectId: "p1", editionDate: "2026-10-30", tipo: "escrever_post", chave: "s1", instrucao: {}, material: {}, esquema: {} });
    await tarefas.cancelar(t.id, ["[SOCIAL_REJECT_UNVERIFIED] ainda não passou pela verificação de finalista"]);
    const passo = await proximoPassoDoDia(projeto, "2026-10-30", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.id).toBe(t.id);
    expect(passo.tipo === "tarefa" && passo.tarefa.estado).toBe("reparar");
  });

  it("foto recusada volta ao Claude uma vez para achar na web, e depois vira aviso", async () => {
    const { d, tarefas, planos, fotos } = deps();
    const plano = await planos.doDia("p1", "2026-11-07");
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "producao", itens: { ...PLANO_VAZIO, posts: ["s1"] } });
    (candidata as { factualPackage: unknown }).factualPackage = { verified_facts: ["x"] };
    fotos.set("s1", { status: "NO_VALID_IMAGE" });
    const foto = await tarefas.abrir({ projectId: "p1", editionDate: "2026-11-07", tipo: "escolher_foto", chave: "s1", instrucao: {}, material: {}, esquema: {} });
    await tarefas.entregar(foto.id, { escolha: null }, "claude");
    let passo = await proximoPassoDoDia(projeto, "2026-11-07", d);
    expect(passo.tipo === "tarefa" && passo.tarefa.id).toBe(foto.id);
    expect(passo.tipo === "tarefa" && passo.tarefa.motivos.join(" ")).toContain("imagem_url");
    await tarefas.entregar(foto.id, { escolha: null }, "claude");
    passo = await proximoPassoDoDia(projeto, "2026-11-07", d);
    expect(passo.tipo).toBe("pronto");
    expect(passo.avisos?.join(" ")).toContain("sem foto aprovada");
  });

  it("recusadas todas as fotos, o texto é escrito e o rascunho espera a foto (16/12/2026)", async () => {
    const { d, tarefas, planos, fotos } = deps();
    const plano = await planos.doDia("p1", "2026-11-07");
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "producao", itens: { ...PLANO_VAZIO, posts: ["s1"] } });
    (candidata as { factualPackage: unknown }).factualPackage = { verified_facts: ["x"] };
    fotos.set("s1", { status: "NO_VALID_IMAGE" });
    const foto = await tarefas.abrir({ projectId: "p1", editionDate: "2026-11-07", tipo: "escolher_foto", chave: "s1", instrucao: {}, material: {}, esquema: {} });
    await tarefas.entregar(foto.id, { escolha: null }, "claude");
    await tarefas.pedirReparo(foto.id, {}, ["procure na web"], "plataforma");
    await tarefas.entregar(foto.id, { escolha: null }, "claude");

    let guardado = false;
    const pedidos: unknown[] = [];
    const comRascunho: DepsDoDiretor = {
      ...d,
      rascunhoSemFoto: async () => guardado,
      iniciarPost: async (_p, data, id, opcoes) => {
        pedidos.push(opcoes);
        return tarefas.abrir({ projectId: "p1", editionDate: data, tipo: "escrever_post", chave: id, instrucao: {}, material: {}, esquema: {} });
      },
      agendarPost: async () => ((guardado = true), { ok: true }),
    };
    let passo = await proximoPassoDoDia(projeto, "2026-11-07", comRascunho);
    expect(passo.tipo === "tarefa" && passo.tarefa.tipo).toBe("escrever_post");
    expect(pedidos).toEqual([{ semFoto: true }]);
    if (passo.tipo === "tarefa") await tarefas.entregar(passo.tarefa.id, { pronto: { em: "agora" } }, "claude");
    for (let i = 0; i < 2; i += 1) {
      passo = await proximoPassoDoDia(projeto, "2026-11-07", comRascunho);
      expect(passo.tipo).toBe("pronto");
      expect(passo.avisos?.join(" ")).toContain("FALTA FOTO PARA O CARROSSEL");
    }
    expect(guardado).toBe(true);
  });

  it("a newsletter que falha não para o dia: vira aviso", async () => {
    const { d, planos, fotos } = deps();
    d.avancarNewsletter = async () => {
      throw new Error("encontradas 1, mínimo 2");
    };
    const plano = await planos.doDia("p1", "2026-11-08");
    await planos.atualizar(plano.id, { estado: "aprovado", etapa: "producao", itens: { ...PLANO_VAZIO, newsletter: ["s1"] } });
    fotos.set("s1", { status: "SELECTED" });
    (candidata as { factualPackage: unknown }).factualPackage = { verified_facts: ["x"] };
    const passo = await proximoPassoDoDia(projeto, "2026-11-08", d);
    expect(passo.tipo).toBe("pronto");
    expect(passo.avisos?.join(" ")).toContain("mínimo 2");
  });
});
