import { identidadeDaImagem } from "@/lib/imagem-da-capa";
import { z } from "zod";
import type { Project } from "@/lib/server/projects";
import type { CenaDaPauta } from "@/lib/server/visual/cena-da-pauta";
import { SISTEMA_DA_CONFERENCIA, paraConferir } from "@/lib/server/visual/conferencia-visual";
import { resolveVisualAsset, type Conferente, type OpcoesDeResolucao, type PautaParaImagem } from "@/lib/server/visual/resolver";
import type { AssetVisual, ResultadoVisual } from "@/lib/server/visual/tipos";
import { fotosDoWorker, imagemDoWorker } from "@/lib/server/visual/acervo/worker-remoto";
import { autorDaFoto } from "@/lib/server/social/legenda-final";
import { direitosDoAsset, licencaPendente } from "@/lib/server/visual/direitos";
import { cabeNaTelaCheia, motivoDoTamanho, type Medidor } from "@/lib/server/social/foto-do-carrossel";
import type { Tarefa, TarefasStore } from "../tarefas-store";
import { errosRecentesDaEtapa } from "@/lib/server/aprovacao/memoria-de-reprovacao";

/**
 * A foto da pauta pelo Claude (29/10/2026).
 *
 * O resolvedor da esteira roda inteiro (acervo, bancos oficiais, Commons,
 * Pexels, a escada da cena), mas com um conferente que NÃO chama modelo: ele
 * anota cada foto que a esteira mandaria abrir e responde "ainda não". As
 * anotadas, até seis, viram a tarefa `escolher_foto`, que o Claude vê como
 * imagem, com o critério da conferência visual da esteira
 * (`SISTEMA_DA_CONFERENCIA`). A escolha vira o `ResultadoVisual` da pauta, em
 * `imagem_da_pauta`, de onde todos os canais leem.
 *
 * A cena (o que fotografar quando não há pessoa nem órgão) vem do Claude, no
 * plano do dia: a pergunta ao modelo também não sai.
 */

export const TIPO_DA_FOTO = "escolher_foto" as const;
// 8 desde 04/12/2026: até quatro do banco e ainda sobra lugar para as de fora.
export const MAXIMO_DE_CANDIDATAS = 8;
const PISO_DE_CONFIANCA = 70;

export type CandidataDeFoto = {
  indice: number;
  papel: string;
  imageUrl: string;
  /** A versão leve, que o MCP baixa para mostrar ao Claude. */
  previa: string;
  fonte: string;
  credito: string;
  /** A legenda da agência, quando a foto vem do banco. */
  legenda?: string;
  /** A página onde a foto está publicada, a medida do arquivo, a agência e o estado da licença (16/12/2026). */
  pagina?: string;
  largura?: number;
  altura?: number;
  agencia?: string;
  fotografo?: string;
  creditoOriginal?: string;
  licenca?: string;
  licencaPendente?: boolean;
  /** O recorte 4:5 dela é menor que o slide: serve ao portal e à newsletter, e não ao carrossel (17/12/2026). */
  foraDoCarrossel?: boolean;
  asset: AssetVisual;
};

/** Pura: o que a revisão mostra de cada candidata, lido do asset. */
export function fichaDaFoto(a: AssetVisual): Pick<CandidataDeFoto, "pagina" | "largura" | "altura" | "agencia" | "fotografo" | "creditoOriginal" | "licenca" | "licencaPendente" | "foraDoCarrossel"> {
  const m = (a.metadata ?? {}) as Record<string, unknown>;
  // O banco conceitual (Pexels, Unsplash) gravava 1200x800 fixo, que não é a medida da foto.
  const medida = (!m.provedor || m.medidaReal) && a.width && a.height ? { largura: a.width, altura: a.height } : {};
  const agencia = String(m.agencia ?? m.banco_nome ?? "");
  const creditoOriginal = String(m.creditoOriginal ?? "") || a.attribution || "";
  const fotografo = autorDaFoto(a);
  return {
    ...(a.sourcePageUrl ? { pagina: a.sourcePageUrl } : {}),
    ...medida,
    ...(medida.largura && !cabeNaTelaCheia(medida) ? { foraDoCarrossel: true } : {}),
    ...(agencia ? { agencia } : {}),
    ...(fotografo && fotografo !== agencia ? { fotografo } : {}),
    ...(creditoOriginal ? { creditoOriginal } : {}),
    ...(a.license ? { licenca: a.license } : {}),
    licencaPendente: licencaPendente(direitosDoAsset(a)),
  };
}

/** O conferente que anota e não decide. */
export function conferenteQueAnota(): { conferente: Conferente; anotadas: Array<{ asset: AssetVisual; papel: string }> } {
  const anotadas: Array<{ asset: AssetVisual; papel: string }> = [];
  const vistas = new Set<string>();
  return {
    anotadas,
    conferente: async (asset, contexto) => {
      if (asset.imageUrl && !vistas.has(asset.imageUrl)) {
        vistas.add(asset.imageUrl);
        anotadas.push({ asset, papel: contexto.papel ?? "assunto" });
      }
      return { aprovada: false, descricao: "", motivo: "aguardando a escolha do Claude", paisAparente: null, confianca: 0, falhou: false };
    },
  };
}

export async function candidatasDaFoto(
  pauta: PautaParaImagem,
  cena: CenaDaPauta,
  opcoes: Omit<OpcoesDeResolucao, "conferenciaVisual" | "cenaPronta" | "somenteLeitura">,
  resolver: typeof resolveVisualAsset = resolveVisualAsset,
  doWorker: typeof imagemDoWorker = imagemDoWorker,
  doBancoVarias: typeof fotosDoWorker = fotosDoWorker,
  /** O post é carrossel: mede os arquivos e põe na frente os que enchem o slide sem ampliar (17/12/2026). */
  medir?: Medidor,
): Promise<CandidataDeFoto[]> {
  const { conferente, anotadas } = conferenteQueAnota();
  /*
   * O Acervo Worker (fotos da Reuters) entra como PRIMEIRA candidata
   * (03/12/2026). O motor claude_mcp nunca passava por `imagemDaPauta`, onde o
   * worker foi ligado no PR #184, então a foto da Reuters não chegava ao
   * Claude. A trava é a mesma de lá: sem ACERVO_WORKER_LICENSE_APPROVED=true o
   * worker devolve null e a lista é a de antes. Falha do worker também é null.
   */
  /*
   * Até quatro do banco, na ordem do evento (04/12/2026): uma só, a primeira
   * que o banco achava, deixava o Claude sem a foto do depoimento e com um
   * retrato antigo, e ele descia para o Commons.
   */
  const doBanco = await doBancoVarias(pauta, opcoes).catch(() => [] as AssetVisual[]);
  for (const asset of doBanco) if (asset.imageUrl) anotadas.push({ asset, papel: "acervo_worker" });
  if (!doBanco.length) {
    const doAcervo = await doWorker(pauta, opcoes).catch(() => null);
    if (doAcervo?.asset?.imageUrl) anotadas.push({ asset: doAcervo.asset, papel: "acervo_worker" });
  }
  await resolver(pauta, { ...opcoes, conferenciaVisual: conferente, cenaPronta: cena, somenteLeitura: true });
  /*
   * Câmara e Senado logo depois do banco da Reuters (07/12/2026, decisão do
   * dono): a Reuters quase não tem foto de político brasileiro (Caiado, Zema,
   * Alcolumbre saíram com zero na coleta), e a foto da Câmara e do Senado é
   * nova, com licença e crédito. Antes ela podia ficar atrás do Commons e da
   * web, e até fora das oito.
   */
  const ordem = (papelEFonte: { asset: AssetVisual; papel: string }) =>
    papelEFonte.papel === "acervo_worker" ? 0 : papelEFonte.asset.source === "banco_oficial" ? 1 : 2;
  const ordenadas = anotadas.map((a, i) => ({ a, i })).sort((x, y) => ordem(x.a) - ordem(y.a) || x.i - y.i).map((x) => x.a);
  let lista = ordenadas;
  if (medir) {
    const medidas = await Promise.all(
      ordenadas.slice(0, MAXIMO_DE_CANDIDATAS * 2).map(async (o) => {
        const m = await medir(o.asset.imageUrl).catch(() => null);
        const asset = m ? { ...o.asset, width: m.largura, height: m.altura, metadata: { ...o.asset.metadata, medidaReal: true } } : o.asset;
        // O site não respondeu: na LISTA vale a medida que a fonte declara; na entrega e no render o arquivo é medido.
        const declarada = !m && !o.asset.metadata?.provedor && o.asset.width && o.asset.height ? { largura: o.asset.width, altura: o.asset.height } : null;
        return { papel: o.papel, asset, serve: motivoDoTamanho(m ?? declarada) === null };
      }),
    );
    lista = [...medidas.filter((m) => m.serve), ...medidas.filter((m) => !m.serve)];
  }
  return lista.slice(0, MAXIMO_DE_CANDIDATAS).map(({ asset, papel }, i) => ({
    indice: i,
    papel,
    imageUrl: asset.imageUrl,
    previa: paraConferir(asset.imageUrl),
    fonte: String(asset.source),
    credito: asset.attribution ?? "",
    ...fichaDaFoto(asset),
    // A legenda da agência diz o que a foto mostra e quando: é ela que separa o depoimento do retrato antigo.
    ...(typeof (asset.metadata as Record<string, unknown> | null)?.legenda === "string" && (asset.metadata as Record<string, string>).legenda
      ? { legenda: (asset.metadata as Record<string, string>).legenda.slice(0, 400) }
      : {}),
    asset,
  }));
}

export const EscolhaDaFotoSchema = z.object({
  escolha: z.number().int().min(0).nullable().describe("O índice da foto escolhida, ou null se nenhuma serve."),
  descricao: z.string().describe("O que se vê na foto escolhida (ou por que nenhuma serve)."),
  confianca: z.number().min(0).max(100),
  motivo: z.string().default(""),
  /*
   * Autonomia do Claude (06/11/2026): nenhuma candidata serve? Ele acha a foto
   * na web pelo chat (imagem_url com autor e fonte) ou com buscar_imagens
   * (imagem_id). Recusar todas derrubava o post da pauta.
   */
  imagem_url: z.string().optional().describe("Link DIRETO do arquivo de uma foto que você achou na web, quando nenhuma candidata serve."),
  imagem_id: z.string().optional().describe("Ou o id de uma candidata de buscar_imagens."),
  autor: z.string().optional().describe("Com imagem_url: quem fotografou, ou a instituição dona da foto."),
  fonte: z.string().optional().describe("Com imagem_url: o site ou a agência de onde ela veio."),
  pagina: z.string().optional().describe("Com imagem_url: a página onde a foto está publicada."),
  so_portal_e_newsletter: z
    .boolean()
    .optional()
    .describe("true só quando NENHUMA foto da pauta enche o slide sem ampliar: esta foto vale para a matéria e a newsletter, e o post fica em rascunho com \"Falta foto para o carrossel\"."),
  /*
   * O Reel corta a foto em 9:16 (09/11/2026). Sem detector de rosto no motor
   * Claude, quem diz onde está o assunto é quem olhou a foto.
   */
  foco: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .optional()
    .describe("Onde está o rosto ou o assunto na foto escolhida, em fração da largura (x) e da altura (y), 0 a 1. O Reel corta a foto em 9:16 em volta deste ponto."),
  /*
   * O carrossel de notícia (09/11/2026): cada slide é foto, e foto diferente da
   * capa. Slide sem foto sai do carrossel.
   */
  extras: z
    .array(
      z.object({
        escolha: z.number().int().min(0).nullable().optional().describe("O índice de uma candidata, ou null com imagem_url/imagem_id."),
        imagem_url: z.string().optional(),
        imagem_id: z.string().optional(),
        autor: z.string().optional(),
        fonte: z.string().optional(),
        pagina: z.string().optional(),
        descricao: z.string().default(""),
        foco: z
          .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
          .optional()
          .describe("Onde está o ROSTO de quem o slide nomeia, de 0 a 1 na foto (x da esquerda, y do topo). Obrigatório: é o ponto do recorte."),
      }),
    )
    .max(4)
    .optional()
    .describe("Só quando a tarefa pede fotos para o carrossel: as fotos dos slides, na ordem, todas diferentes da capa."),
});

/** Uma foto de slide já resolvida: o que a arte do carrossel desenha e o crédito da legenda. */
export type FotoDoSlide = {
  imageUrl: string;
  attribution: string;
  foco?: { x: number; y: number };
  /** Os direitos da foto, para a pendência aparecer na revisão (16/12/2026). */
  rightsStatus?: string;
  agencia?: string;
  creditoOriginal?: string;
};

/*
 * O texto do slide ocupa a metade de baixo da peça (04/12/2026): rosto abaixo
 * disso fica atrás das letras, como o do Musk no quadro do Capitólio e embaixo
 * do boné "Gulf of America". A foto de slide chega com o ponto do rosto, e o
 * rosto que está na metade de baixo da foto é recusado.
 */
export const ROSTO_MAIS_BAIXO_DO_SLIDE = 0.5;

const ESQUEMA = z.toJSONSchema(EscolhaDaFotoSchema, { io: "input" }) as Record<string, unknown>;

export type MaterialDaFoto = {
  storyId: string;
  titulo: string;
  resumo: string;
  categoria: string;
  candidatas: Array<Omit<CandidataDeFoto, "asset">>;
  /** Os assets inteiros, para a entrega montar o resultado sem resolver de novo. */
  assets: AssetVisual[];
  /** O post desta pauta é carrossel: quantas fotos de slide pedir além da capa. */
  fotosDoCarrossel?: number;
  /** Os quatro níveis da foto (03/12/2026): o termo do acervo e o estado de cada nível, já em texto. */
  termoDoAcervo?: string;
  niveis?: string;
};

/*
 * A capa do Not Journal (benchmark de 02/12/2026, as 8 capas de mais curtidas):
 * o protagonista em close, rosto e ombros ocupando dois terços da peça,
 * expressão forte, fundo escuro. As nossas saíam em plano aberto, palco com a
 * pessoa pequena, cena genérica ou cartão com logotipo.
 */
export const CAPA_EM_CLOSE =
  "CAPA: quando a manchete nomeia uma pessoa, a capa é ELA EM CLOSE, rosto e ombros ocupando a maior parte da foto, expressão forte (falando, reagindo), fundo sem distração. " +
  "Plano aberto, palco com a pessoa pequena, multidão, foto de grupo ou retrato antigo só quando não houver close; entre um retrato de anos atrás e uma foto de imprensa recente em close, a recente. " +
  "Quando a manchete nomeia empresa ou órgão, a capa é quem fala por ela em close (CEO, presidente, ministro) ou a marca legível; cena genérica só quando a manchete não nomeia ninguém. " +
  "Se nenhuma candidata é close do protagonista, procure um antes de aceitar o plano aberto. " +
  // 04/12/2026, o dono: Jensen saiu num retrato antigo numa pauta sobre o depoimento dele, e Musk num retrato de estúdio.
  "A melhor capa é a pessoa NO ACONTECIMENTO da pauta: depondo na audiência, discursando no evento, chegando ao tribunal, na data da notícia. " +
  "Leia a LEGENDA das candidatas do banco (acervo_worker): a que descreve o mesmo acontecimento, com data recente, vence o retrato. " +
  "\"File Photo\" (foto de arquivo) só quando não houver foto do acontecimento nem foto recente da pessoa em ação. " +
  // 08/12/2026, o dono, de novo com o Musk: "isso nunca mais deve acontecer". Virou proibição, não último recurso.
  "Retrato posado de estúdio ou retrato oficial de fundo liso NUNCA vai para a capa nem para slide, nem como último recurso: " +
  "sem foto da pessoa em ação, use a pessoa em outro evento recente, a marca legível da empresa ou o lugar do acontecimento. " +
  // 08/12/2026, o dono revendo os 20 carrosséis do dia: cada regra abaixo é uma capa que ele devolveu.
  "Quem a manchete nomeia APARECE na capa, inteiro e no centro do recorte 4:5: o Maduro numa pauta sobre o Maduro, nunca só o soldado ou uma cena sem ele; o Trump centrado, nunca cortado na borda. " +
  // 16/12/2026, a doação da MacKenzie Scott, "ex-mulher de Jeff Bezos": a capa só tinha ela.
  "Manchete que nomeia DUAS pessoas pede capa com AS DUAS JUNTAS na mesma foto, rostos inteiros e o meio do par no centro do recorte; procure essa foto antes de aceitar só uma, e só fique com uma se não existir foto boa das duas. " +
  "Empresa nomeada com porta-voz desconhecido do público brasileiro: a capa é o LOGOTIPO legível da empresa (a fachada com o nome, o logo no estande), não o executivo que ninguém reconhece. " +
  // 16/12/2026: "OpenA" na capa, o nome largo cortado dos dois lados pelo recorte 4:5.
  "O logotipo aparece INTEIRO no recorte 4:5, com folga dos dois lados. Nome comprido escrito na horizontal (OpenAI, Goldman Sachs, SpaceX) quase nunca cabe: use a foto em que ele aparece menor (a fachada, o celular na mão, o símbolo), nunca o letreiro ocupando a largura toda da foto. " +
  "Político que não é o assunto da pauta não vai para a capa, mesmo que apareça na matéria. " +
  "Pauta de lugar ou acidente sem pessoa nomeada: o lugar do fato visto de cima ou de longe (o aeroporto, o rio, o prédio), nunca um detalhe que não se reconhece. " +
  "Foto de outro assunto (um lançamento de foguete numa pauta de fusão, um palco genérico) é recusa: a imagem tem que contar a mesma história da manchete. " +
  /*
   * 08/12/2026, o dono: a foto "deve parar o scrolling, ter AIDA, chamar
   * atenção". Régua adaptada da habilidade youtube-thumbnail de
   * charlie947/social-media-skills (licença MIT): rosto grande, expressão,
   * um foco só, contraste, e conferir no tamanho do celular.
   */
  "A CAPA PARA O SCROLL, depois do portão do assunto (relação com o conteúdo vem primeiro, sempre): é a Atenção do AIDA, a primeira coisa que o leitor vê no feed. " +
  "Entre as candidatas que contam a história certa, vence a que: tem o rosto ocupando de 30% a 50% da foto; mostra expressão forte (falando, reagindo, tenso, surpreso), nunca neutra de crachá; " +
  "tem UM foco claro (a pessoa, ou a pessoa e o objeto da notícia), sem dez coisas disputando o olho; tem contraste alto entre o assunto e o fundo; " +
  "e continua legível no tamanho do celular, com a peça a 360 px de largura (olhe a miniatura antes de decidir). Diga em `motivo` por que a escolhida para o scroll. " +
  "As candidatas do banco vêm primeiro e já na ordem do acontecimento; desça para o Commons e a web só quando nenhuma delas serve. " +
  // 07/12/2026, decisão do dono: para político brasileiro, Câmara e Senado são fonte principal, não queda.
  "Político ou autoridade do Brasil: a foto da Câmara ou do Senado (fonte banco_oficial) vale tanto quanto a da Reuters; com a pessoa na legenda e data recente, ela é a escolha, sem esperar o coletor nem gastar o Apify. ";

export async function abrirFoto(projeto: Project, data: string, material: MaterialDaFoto, tarefas: TarefasStore): Promise<Tarefa> {
  const lista = material.candidatas
    .map(
      (c) =>
        `[${c.indice}] ${c.papel === "cena" ? "CONTEXTO" : "ASSUNTO"} · ${c.agencia ?? c.fonte} · ${c.credito || "sem crédito"}` +
        (c.largura && c.altura ? ` · ${c.largura}x${c.altura}` : "") +
        (c.foraDoCarrossel ? " · PEQUENA PARA O CARROSSEL (só portal e newsletter)" : "") +
        (c.licencaPendente ? " · licença pendente (o dono decide na revisão; não é motivo para recusar)" : "") +
        (c.legenda ? `\n    legenda: ${c.legenda}` : ""),
    )
    .join("\n");
  // 08/12/2026: as regras de foto que o dono aprovou e as fotos que ele recusou no canal chegam à
  // escolha, como as de texto já chegam ao redator. Falha de leitura devolve vazio e não segura a foto.
  const naoRepetir = await errosRecentesDaEtapa(projeto, "post", "imagem");
  return tarefas.abrir({
    projectId: projeto.id,
    editionDate: data,
    tipo: TIPO_DA_FOTO,
    chave: material.storyId,
    instrucao: {
      system: SISTEMA_DA_CONFERENCIA,
      user:
        `MANCHETE: ${material.titulo}\nRESUMO: ${material.resumo}\nEDITORIA: ${material.categoria}\n\n` +
        `As fotos candidatas vêm como imagens, na ordem dos índices:\n${lista}\n\n` +
        (material.niveis ?? "") +
        (material.candidatas.length
          ? "Escolha UMA que sustenta a manchete pelo critério acima (foto de CONTEXTO só precisa ambientar o assunto). "
          : "A busca automática não achou candidata. ") +
        "Se nenhuma serve, NÃO deixe a pauta sem foto: procure você mesmo na web (site ou sala de imprensa da empresa, agência, Wikipedia, Flickr) " +
        "ou com a ferramenta buscar_imagens, confira com ver_imagem, e entregue escolha null com imagem_url (link direto do arquivo), autor e fonte, " +
        "ou com imagem_id de buscar_imagens ou de fotos_do_acervo. Pauta sem foto não vira post. " +
        CAPA_EM_CLOSE +
        "A capa sai em 4:5: prefira foto em que o assunto caiba num recorte vertical, e diga em `foco` onde está o rosto ou o assunto (x e y de 0 a 1). " +
        (material.fotosDoCarrossel
          ? `ESTE POST É CARROSSEL: além da foto da capa, entregue em \`extras\` ${material.fotosDoCarrossel} fotos DIFERENTES para os slides, na ordem ` +
            "(outro ângulo, outra pessoa citada, o lugar, o produto, o número em contexto), pelo índice de uma candidata ou com imagem_url, autor e fonte. Slide sem foto sai do carrossel. " +
            "TAMANHO: a foto ocupa o slide inteiro (1080x1350) e não pode ser ampliada. O arquivo da capa e o de cada slide precisam de pelo menos 1080 px de largura E 1350 px de altura; foto deitada 3:2 precisa de 2025x1350. " +
            "A plataforma mede o arquivo e recusa a menor: passe à próxima candidata, e procure a maior versão na fonte. Se nenhuma da pauta servir, entregue a melhor com so_portal_e_newsletter true. " +
            "Cada foto mostra QUEM o slide nomeia: o protagonista de perto no slide da fala dele, a outra pessoa da história (o cônjuge, o sócio, o rival, quem acusa), " +
            "os dois juntos quando o slide é sobre a relação, o líder do país ou do órgão no slide da reação dele. Foto de imprensa vale quando é a única da pessoa; diga a fonte. " +
            "Nunca prédio, telhado ou fachada genérica no lugar de uma pessoa nomeada, e nunca a mesma pessoa no mesmo ângulo em dois slides. " +
            "O TEXTO DO SLIDE COBRE A METADE DE BAIXO DA PEÇA: em cada foto de slide diga em `foco` onde está o rosto (x e y de 0 a 1); rosto na metade de baixo da foto (y acima de 0,5) é recusado, porque fica atrás das letras. " +
            "Recuse também a foto em que o rosto aparece pequeno no meio de muita coisa (quadro, multidão, plano aberto) ou em que um texto domina a imagem (boné, cartaz, faixa, letreiro): o slide mostra a pessoa, não a mensagem de outra pessoa. "
          : "") +
        `Confiança abaixo de ${PISO_DE_CONFIANCA} é recusa.` +
        (naoRepetir ? `\n\n${naoRepetir}` : ""),
      orientacao: "Olhe as imagens anexadas e responda SÓ com o JSON do esquema.",
    },
    material: material as unknown as Record<string, unknown>,
    esquema: ESQUEMA,
  });
}

/** Pura: a escolha vira o resultado da pauta, ou a recusa. */
export function resultadoDaEscolha(material: MaterialDaFoto, bruto: unknown): { ok: true; resultado: ResultadoVisual } | { ok: false; motivo: string } {
  const lido = EscolhaDaFotoSchema.safeParse(bruto);
  if (!lido.success) return { ok: false, motivo: `a resposta não cabe no esquema: ${lido.error.issues[0]?.message ?? ""}` };
  const e = lido.data;
  const asset = e.escolha === null ? null : material.assets[e.escolha];
  const papel = e.escolha === null ? null : material.candidatas[e.escolha]?.papel;
  const aprovada = Boolean(asset) && e.confianca >= PISO_DE_CONFIANCA;
  return {
    ok: true,
    resultado: {
      storyId: material.storyId,
      entidade: null,
      asset:
        aprovada && asset
          ? { ...asset, conferenciaVisual: { descricao: e.descricao, motivo: `conferida pelo Claude${e.motivo ? `: ${e.motivo}` : ""}`, paisAparente: null, confianca: e.confianca } }
          : null,
      assetSecundario: null,
      status: aprovada ? "SELECTED" : "NO_VALID_IMAGE",
      motivo: aprovada ? null : "VISUAL_CHECK_FAILED",
      fontesConsultadas: [{ fonte: "biblioteca_interna", encontrados: material.candidatas.length, nota: `conferida pelo Claude: ${e.descricao.slice(0, 200)}` }],
      recusados: [],
      legenda: "",
      caminho: papel === "cena" ? "cena" : "entidade",
    },
  };
}

/** A foto que o Claude achou fora das candidatas vira asset (Storage, crédito); string é o motivo da recusa. */
export type FotoDaWeb = (escolha: { imagem_url?: string; imagem_id?: string; autor?: string; fonte?: string; pagina?: string }) => Promise<AssetVisual | string>;

async function comFotoDaWeb(
  material: MaterialDaFoto,
  bruto: unknown,
  fotoDaWeb: FotoDaWeb,
): Promise<{ ok: true; resultado: ResultadoVisual } | { ok: false; motivo: string }> {
  const lido = EscolhaDaFotoSchema.safeParse(bruto);
  if (!lido.success || (!lido.data.imagem_url && !lido.data.imagem_id) || lido.data.escolha !== null) return resultadoDaEscolha(material, bruto);
  const asset = await fotoDaWeb(lido.data);
  if (typeof asset === "string") return { ok: false, motivo: `a foto indicada não serviu: ${asset}` };
  return {
    ok: true,
    resultado: {
      storyId: material.storyId,
      entidade: null,
      asset: { ...asset, conferenciaVisual: { descricao: lido.data.descricao, motivo: "escolhida pelo Claude fora das candidatas", paisAparente: null, confianca: lido.data.confianca } },
      assetSecundario: null,
      status: "SELECTED",
      motivo: null,
      fontesConsultadas: [{ fonte: "biblioteca_interna", encontrados: 1, nota: `foto achada pelo Claude: ${lido.data.descricao.slice(0, 200)}` }],
      recusados: [],
      legenda: "",
      caminho: "entidade",
    },
  };
}

/** As fotos dos slides do carrossel, resolvidas na entrega. Foto que não serve vira recusa, sem derrubar a capa. */
export async function fotosDosSlides(
  material: MaterialDaFoto,
  bruto: unknown,
  capa: string,
  fotoDaWeb?: FotoDaWeb,
  /** As fotos (identidade do arquivo) dos OUTROS posts do mesmo dia (04/12/2026). */
  usadasNoDia: Set<string> = new Set(),
  medir?: Medidor,
): Promise<{ fotos: FotoDoSlide[]; recusas: string[]; pequenas: number }> {
  const lido = EscolhaDaFotoSchema.safeParse(bruto);
  const pedidos = lido.success ? (lido.data.extras ?? []) : [];
  const fotos: FotoDoSlide[] = [];
  const recusas: string[] = [];
  let pequenas = 0;
  const vistas = new Set([capa]);
  for (const [i, e] of pedidos.entries()) {
    let asset: AssetVisual | string | null = null;
    if (typeof e.escolha === "number") asset = material.assets[e.escolha] ?? `a candidata ${e.escolha} não existe`;
    else if ((e.imagem_url || e.imagem_id) && fotoDaWeb) asset = await fotoDaWeb(e);
    else asset = "sem escolha, imagem_url nem imagem_id";
    if (typeof asset === "string") {
      recusas.push(`foto ${i + 1} do carrossel: ${asset}`);
      continue;
    }
    if (!asset?.imageUrl || vistas.has(asset.imageUrl)) {
      recusas.push(`foto ${i + 1} do carrossel: repete outra foto do post`);
      continue;
    }
    /*
     * A mesma foto em dois carrosséis do dia (04/12/2026): o retrato de Jensen
     * Huang em Stanford saiu no slide 2 do post do depoimento e no slide 3 do
     * post do Musk. Cada post confere só as próprias fotos; agora confere as
     * do dia.
     */
    if (usadasNoDia.has(identidadeDaImagem(asset.imageUrl))) {
      recusas.push(`foto ${i + 1} do carrossel: já saiu em outro post ou matéria nos últimos 30 dias; escolha outra`);
      continue;
    }
    if (!e.foco) {
      recusas.push(`foto ${i + 1} do carrossel: falta o \`foco\` (onde está o rosto de quem o slide nomeia)`);
      continue;
    }
    if (e.foco.y > ROSTO_MAIS_BAIXO_DO_SLIDE) {
      recusas.push(`foto ${i + 1} do carrossel: o rosto está na metade de baixo da foto (y ${e.foco.y}) e ficaria atrás do texto; escolha uma foto com o rosto no alto`);
      continue;
    }
    const pequena = medir ? motivoDoTamanho(await medir(asset.imageUrl).catch(() => null)) : null;
    if (pequena) {
      pequenas += 1;
      recusas.push(`foto ${i + 1} do carrossel: ${pequena}`);
      continue;
    }
    vistas.add(asset.imageUrl);
    const m = asset.metadata ?? {};
    fotos.push({
      imageUrl: asset.imageUrl,
      attribution: asset.attribution ?? "",
      foco: e.foco,
      ...(licencaPendente(direitosDoAsset(asset)) ? { rightsStatus: asset.rightsStatus } : {}),
      ...(m.agencia ? { agencia: String(m.agencia) } : {}),
      ...(m.creditoOriginal ? { creditoOriginal: String(m.creditoOriginal) } : {}),
    });
  }
  return { fotos, recusas, pequenas };
}

export type DepsDaFoto = {
  fotoDaWeb?: FotoDaWeb;
  /** Mede o arquivo da foto. Ausente, o tamanho só é conferido no render. */
  medir?: Medidor;
  /** As fotos dos outros posts e matérias dos últimos 30 dias (era só o dia até 08/12/2026), pela identidade do arquivo. Ausente, não confere. */
  fotosDoDia?: (projectId: string, data: string, storyId: string) => Promise<Set<string>>;
  tarefas: TarefasStore;
  gravarFoto: (projectId: string, resultado: ResultadoVisual) => Promise<void>;
  /**
   * As fotos dos slides do post já gravado, quando elas mudaram (14/12/2026).
   * Até aqui só a troca da CAPA chegava ao post: o revisor reprovava a foto de
   * um slide, a escolha era refeita com a mesma capa, e o carrossel seguia com
   * a foto velha. Ausente, não troca. Erro volta como texto e não segura a entrega.
   */
  trocarFotosDosSlides?: (projectId: string, data: string, storyId: string, fotos: FotoDoSlide[]) => Promise<string | null>;
};

export async function entregarFoto(
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  deps: DepsDaFoto,
): Promise<{ ok: true; desfecho: "foto"; storyId: string; comFoto: boolean } | { ok: true; desfecho: "reparar"; tarefa: Tarefa; motivos: string[] }> {
  const material = tarefa.material as unknown as MaterialDaFoto;
  const r = deps.fotoDaWeb ? await comFotoDaWeb(material, resultado, deps.fotoDaWeb) : resultadoDaEscolha(material, resultado);
  if (!r.ok) {
    return { ok: true, desfecho: "reparar", motivos: [r.motivo], tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, [r.motivo], quem) };
  }
  const usadasNoDia = deps.fotosDoDia ? await deps.fotosDoDia(tarefa.projectId, tarefa.editionDate, material.storyId).catch(() => new Set<string>()) : new Set<string>();
  const capa = r.resultado.asset?.imageUrl ?? "";
  if (capa && usadasNoDia.has(identidadeDaImagem(capa))) {
    const motivo = "a foto da capa já saiu em outro post ou matéria nos últimos 30 dias: escolha outra (de preferência do banco, do mesmo acontecimento)";
    return { ok: true, desfecho: "reparar", motivos: [motivo], tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, [motivo], quem) };
  }
  const reparar = async (motivos: string[]) => ({ ok: true as const, desfecho: "reparar" as const, motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) });
  const medir = material.fotosDoCarrossel ? deps.medir : undefined;
  const soPortal = (resultado as { so_portal_e_newsletter?: unknown } | null)?.so_portal_e_newsletter === true;
  const capaPequena = capa && medir ? motivoDoTamanho(await medir(capa).catch(() => null)) : null;
  if (capaPequena && !soPortal) {
    const servem = material.candidatas.filter((c) => !c.foraDoCarrossel && c.largura && c.imageUrl !== capa).map((c) => c.indice);
    return reparar([
      `A capa não serve para o carrossel: ${capaPequena}. ` +
        (servem.length ? `Tente a próxima candidata; com tamanho para o slide: ${servem.join(", ")}. ` : "Nenhuma outra candidata tem tamanho: procure a versão maior na fonte, na web ou em buscar_imagens. ") +
        "Se nenhuma foto da pauta servir, entregue a melhor com so_portal_e_newsletter true: ela vale para a matéria e a newsletter, e o post fica em rascunho.",
    ]);
  }
  // Os slides são medidos antes de gravar: foto pequena volta uma vez, para a próxima candidata entrar no lugar.
  const extras = capaPequena
    ? { fotos: [], recusas: [], pequenas: 0 }
    : await fotosDosSlides(material, resultado, capa, deps.fotoDaWeb, usadasNoDia, medir);
  if (extras.pequenas > 0 && extras.fotos.length < (material.fotosDoCarrossel ?? 0) && tarefa.tentativas < 2) {
    return reparar([...extras.recusas, "Troque só as fotos recusadas pela próxima que sirva; mantenha a capa e as outras."]);
  }
  // O foco vai com a foto (16/12/2026): a capa trocada herdava o enquadramento da foto anterior e cortava o rosto.
  const focoDaCapa = (resultado as { foco?: { x?: number; y?: number } } | null)?.foco;
  if (r.resultado.asset && focoDaCapa) r.resultado.asset.metadata = { ...r.resultado.asset.metadata, foco: focoDaCapa };
  await deps.gravarFoto(tarefa.projectId, r.resultado);
  const entregue =
    extras.fotos.length || extras.recusas.length
      ? { ...(resultado as Record<string, unknown>), extras_resolvidas: extras.fotos, extras_recusadas: extras.recusas }
      : resultado;
  await deps.tarefas.entregar(tarefa.id, entregue, quem);
  if (deps.trocarFotosDosSlides && extras.fotos.length) {
    const erro = await deps.trocarFotosDosSlides(tarefa.projectId, tarefa.editionDate, material.storyId, extras.fotos).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    if (erro) console.warn(`[MCP FOTO] ${material.storyId} slides: ${erro}`);
  }
  return { ok: true, desfecho: "foto", storyId: material.storyId, comFoto: r.resultado.status === "SELECTED" };
}
