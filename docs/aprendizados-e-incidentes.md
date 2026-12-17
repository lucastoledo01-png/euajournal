Registro de bugs, causas raiz e decisões não óbvias — pra não repetir o mesmo
diagnóstico do zero da próxima vez. Toda vez que algo quebrar em produção ou
uma decisão de arquitetura/conteúdo não for óbvia, acrescente uma entrada
aqui (curta, indo direto ao sintoma → causa → correção → lição). Não é
changelog de feature, é memória de "por que isso quebrou" e "por que
decidimos assim".

## Quando escrever uma entrada

O critério não é "quebrou em produção". Em 16/09/2026 seis correções ficaram só
na mensagem de commit porque o conserto tinha sido "só código", e várias delas
eram justamente as que se repetem: medida relativa contra pai sem altura,
verificação filtrada pela expectativa, guarda que lê uma chave e grava outra.

Escreva quando **a causa não é óbvia a partir do sintoma**, ou seja quando você
mesmo levaria mais de cinco minutos para reencontrá-la daqui a um mês. Isso
inclui:

- defeito achado ANTES de ir para produção, se a causa era sutil
- armadilha de framework ou de linguagem (precedência, cascata, tipo)
- decisão que parece arbitrária e não é
- erro de MÉTODO, como conferir de um jeito que não confere

Commit conta o que mudou. Teste impede a volta do caso. Esta entrada é a única
que explica o porquê para quem chegar depois.

## Infra & Deploy

### 502 em produção: Next.js standalone escutando no endereço errado

**Sintoma:** `casaloti.ia.br` retornava 502 do Traefik. O contêiner aparecia
"Up" no `docker ps`, e o log mostrava `✓ Ready in 0ms` — parecia saudável.

**Causa raiz:** o `server.js` gerado pelo build standalone do Next lê
`process.env.HOSTNAME` pra decidir o endereço de escuta. Sem essa env fixada
no Dockerfile, ele herdava o `HOSTNAME` que o Docker injeta automaticamente
em todo contêiner (o ID do contêiner) — passando a escutar só nesse endereço
específico, não em `0.0.0.0`. Confirmado via
`docker exec <container> node -e "require('http').get('http://localhost:80', ...)"`
→ `ECONNREFUSED`.

**Correção:** `ENV HOSTNAME=0.0.0.0` na etapa `runner` do `Dockerfile`.

**Lição:** um contêiner "Up" com log de "Ready" não prova que a porta está
aceitando conexão — teste de dentro do próprio contêiner antes de suspeitar
do proxy reverso.

### `dall-e-3` foi descontinuado — geração de imagem falhava 100% silenciosa

**Sintoma:** todos os posts do Instagram saíam com a mesma foto de banco de
imagem repetida, mesmo sendo sobre assuntos completamente diferentes.

**Causa raiz:** `generateCoverImageWithAI` chamava `model: "dall-e-3"`, que
não existe mais na API da OpenAI (`"The model 'dall-e-3' does not exist"`).
A função engolia o erro (`catch { return "" }`) e caía num fallback de ~5
fotos fixas do Unsplash — cujo `default` (sem categoria reconhecida) por
coincidência apontava pra mesma URL do bucket "chatgpt", dobrando a colisão.

**Correção:** trocado pra `gpt-image-1` (família atual). Também mudou o
formato de resposta: a API não aceita mais `response_format`, sempre devolve
`b64_json` (não mais `url`) — o código que tratava o retorno como URL HTTP
precisou ser ajustado pra aceitar `data:` URIs diretamente.

**Lição:** erros de geração de imagem/IA que só resultam em "usa o
fallback" nunca aparecem como erro visível pro usuário — testar a chamada
real à API de tempos em tempos, não só confiar que "sempre funcionou".

### RSS/Instagram: vídeo sendo usado como imagem de capa

**Sintoma:** a newsletter saiu com uma "imagem" quebrada (`<img>` apontando
pra um `.mp4`) na matéria da AWS.

**Causa raiz:** o extrator de imagem de RSS pegava qualquer
`<media:content>`/`<enclosure>` pela tag, sem checar o atributo `type=` nem
a extensão do arquivo — o feed da AWS anexava um vídeo de demonstração
nessa mesma tag. O mesmo padrão existia na coleta de perfis do Instagram:
`media_url` de um post de vídeo/reels aponta pro arquivo de vídeo, não uma
imagem, e o `media_type` vindo da Graph API não era usado pra filtrar.

**Correção:** `parseRSSItems` (RSS) agora exige `type="image/..."` ou
extensão de imagem antes de aceitar a URL; a coleta do Instagram só usa
`media_url` quando `media_type` é `IMAGE` ou `CAROUSEL_ALBUM`. Teste de
regressão em `collector.test.ts`.

**Lição:** ao extrair mídia de fontes externas (RSS, APIs de rede social),
sempre validar o *tipo* declarado, nunca assumir pela presença do campo.

### Cron pode falhar silenciosamente durante uma janela de indisponibilidade

**Sintoma:** um dia inteiro sem newsletter nem posts — nenhuma linha em
`newsroom_runs`, nenhuma edição em `news_editions`.

**Causa raiz:** o cron externo bateu em `/api/cron/newsroom` durante a
janela do 502 acima. A chamada nunca chegou a criar registro nenhum — não
teve erro pra logar porque a aplicação nem respondeu.

**Correção pontual:** disparo manual com `?wait=1` recupera o dia (o cron
não é sensível a data — roda a qualquer hora e gera a edição do dia
corrente).

**Lição / pendência:** não existe hoje nenhum alerta de "o cron devia ter
rodado e não rodou". `newsroom_runs` vazio num dia é indistinguível de "a
aplicação nunca recebeu a chamada" só olhando o painel — precisa checar
ativamente. Vale considerar um monitor externo (ex: healthcheck.io/cron
watchdog) que avisa se não houver run bem-sucedido até um horário limite.

## Conteúdo & IA

### QA de alucinação bloqueando o envio automático — isso é o sistema funcionando

> **Atualização de 2026-09-04.** A conclusão acima valia para o caso concreto,
> mas o portão estava calibrado errado. Ele olhava `qaResult.passed`, que é o
> veredito **genérico** autodeclarado pela IA: ela reprovava por tom, gramática
> ou nota baixa e a newsletter do dia inteiro ficava retida. E o motivo não era
> recuperável — dos sete campos que o checador devolve, só o `passed` era
> gravado; `issues` e `score` iam para um `console.log` dentro do contêiner.
>
> Agora o portão olha só `hallucination_risk`. Fato inventado chegando à lista
> não se desfaz com errata; vírgula errada se desfaz e não vale um dia sem
> edição. O detalhe do QA passou a ser gravado em `news_editions`
> (`qa_score`, `qa_hallucination_risk`, `qa_issues`) e uma retenção dispara
> alerta no Telegram — silêncio foi o que custou seis dias em agosto.
>
> **Lição sobre a lição:** "o sistema está funcionando" precisa ser verificável.
> Um portão cujo motivo de bloqueio não é gravado em lugar nenhum não é um
> portão auditável — é uma parada inexplicável.

**Sintoma:** a campanha do dia ficou como "draft" no Listmonk em vez de
disparar sozinha, sem nenhum erro visível.

**Causa raiz:** não é bug. O pipeline roda um checador de QA
(`qaResult.passed`) que reprovou a edição com `hallucination_risk: true` —
uma matéria incluiu números de comparação (percentuais de benchmark entre
modelos) que não estavam no pacote factual original das fontes. O
`autoSend` só dispara quando `qaResult.passed` é `true`
(`newsroom-service.ts`), então a campanha ficou retida pra revisão humana.

**Correção pontual:** editar a matéria removendo o trecho não verificável,
regerar o HTML (`renderEditionToHtml`) e atualizar a campanha via API do
Listmonk (`PUT /api/campaigns/:id` + `PUT /api/campaigns/:id/status`)
antes de disparar manualmente.

**Lição:** quando uma campanha fica em "draft" sem erro no log, checar
`qaResult` no retorno do cron (ou nos logs) antes de assumir que é bug —
pode ser o QA fazendo o trabalho dele. Vale melhorar a visibilidade disso
no painel de admin (hoje exige olhar o JSON bruto do run).

### GitHub Search API não suporta OR entre parênteses combinado com outro qualificador

**Sintoma:** `(topic:a OR topic:b OR topic:c) pushed:>data` devolvia
`total_count: 0` mesmo com milhares de repositórios em cada tópico
isoladamente.

**Correção:** uma query por tópico só, alternando por dia (`topic-sources.ts`).

**Lição:** testar queries da Search API do GitHub direto contra a API real
antes de assumir que a sintaxe documentada de outras APIs de busca se
aplica igual.

### Instagram Hashtag Search exige aprovação da Meta

Retorna erro `(#10)` em toda chamada sem o recurso "Instagram Public
Content Access" aprovado via App Review. Não é configuração errada — é
bloqueio de permissão mesmo. Hoje desligado via flag
(`INSTAGRAM_LISTENING_ENABLED = false` em `topic-sources.ts`), código pronto
pra religar assim que a aprovação sair.

### Instagram não permite DM automática por "seguiu a conta" — só por comentário

Cogitamos mandar Direct automático assim que alguém segue a conta (sem
precisar comentar nada). Não dá: a regra geral da Messaging API do Instagram
é que só se pode mandar DM pra quem já mandou mensagem primeiro — não existe
webhook público de "novo seguidor". A única exceção documentada é o "Follow to
DM", lançado pela Meta em outubro/2025, mas em beta fechada com o **ManyChat
como parceiro exclusivo** — o campo aparece no schema de webhooks da Meta mas
não na lista de campos publicamente inscritíveis, ou seja, não tem caminho de
acesso pra ferramenta self-hosted nenhuma (OpenReply incluso).

**Lição:** o único gatilho de Direct automatizado disponível pra gente é
comentário com keyword → private reply (exceção que a Meta permite
explicitamente). Não vale reinvestigar "mandar DM no follow" até a Meta abrir
isso como capacidade geral da Graph API.

### Guardrail de PI barrava a declaração da boa prática — duas vezes

**Sintoma.** Em 2026-09-04 o Sistema PROMPT tinha 2 conceitos no banco e os
dois `blocked`; zero assets, zero campanhas publicáveis. Sem conceito não há
aplicações, sem aplicações não há imagem, sem imagem não há post: o funil
inteiro parado por causa do portão.

**Causa.** O guardrail casava os termos proibidos sem olhar o contexto. Um
conceito que escreve `"sem marcas ou logotipos visíveis"` ou `"Não inserir
logos"` — que é exatamente o que se quer que ele escreva — era barrado por
*mencionar* o termo. A primeira correção acrescentou janela de negação e
fronteira de palavra (`"logo de"` casava com `"logo depois"`).

Sobrou um caso: `"aparência de recriação autoral, nunca de material oficial"`.
A lista de negações tinha `jamais` — a variante rara — e **não tinha `nunca`**.

**Corrigido.** `nunca`, `em vez de`, `no lugar de`, `nada de` na lista de
negações. Testes usam os textos reais dos conceitos bloqueados em produção, não
exemplos inventados.

**O segundo problema, maior que o primeiro.** O veredito é **gravado** no
registro, não recalculado na leitura. Afrouxar a regra não alcança o que já
está no banco: os dois conceitos continuariam barrados para sempre, e o
conserto seria `UPDATE` na mão em produção. Daí a rota
`/api/admin/prompt-system/concepts/reavaliar` e o botão no painel.

A reavaliação **só afrouxa** de propósito: conceito que passou a ser reprovado
sob a regra nova continua `draft`. Rebaixar conteúdo já aprovado — possivelmente
já publicado — é decisão editorial, não efeito colateral de um botão.

**Lição.** Portão cujo veredito é persistido precisa nascer com o caminho de
reavaliação. Sem ele, cada calibração do critério deixa um rastro de registros
presos numa regra que não existe mais. E quando um guardrail bloqueia texto,
teste com o texto que ele **deve** aprovar, não só com o que deve barrar — a
falha aqui não foi deixar passar o proibido, foi barrar o recomendado.

### Layout desenhado no painel sem bloco de imagem: manchete branca sobre fundo claro

**Sintoma.** A primeira arte renderizada de verdade do pipeline social V2 saiu com
o título invisível: texto branco sobre o creme do canvas, e a foto aprovada pelo
resolvedor não aparecia em lugar nenhum.

**Causa.** `assembleSlide` dá precedência ao layout desenhado no painel sobre a
variante de código, e dá precedência inteira, sem chrome por cima: quem posicionou
os blocos decidiu tudo. O desenho salvo para `noticia/cover` tem três blocos, um
degradê, a marca e a manchete em branco, e **nenhum bloco de imagem**. Ele foi
desenhado assumindo uma foto que ele mesmo não sabe carregar.

**Corrigido.** `diagnosticarLayout` em `social/arte.ts`. O desenho só manda quando
consegue mostrar o que recebeu: com foto, precisa de um bloco `imagem` de fonte
`fundo`. Caso contrário a variante de código assume, e o diagnóstico sai nomeado
como `LAYOUT_MISSING_IMAGE_SLOT`. A regra é de capacidade, não de gosto.

**Lição.** Nenhum teste de unidade pegaria isso: o layout vem do banco, e o defeito
só existe no encontro entre o desenho salvo e o conteúdo recebido. Precedência total
("o desenho manda") precisa vir com uma checagem de que o desenho serve para o
conteúdo, senão ela transfere para o dado a decisão de quebrar a peça.

### Atribuição de licença guardada em coluna não cumpre a licença

**Sintoma.** Nenhum. É esse o problema.

**Causa.** CC BY e CC BY-SA exigem atribuição visível junto da obra. O autor vinha
do Commons, era avaliado por `avaliarLicenca`, montado por `montarAtribuicao` e
gravado no registro do asset. Só que ninguém desenhava nada: `montarAtribuicao`
estava importado e não usado no resolvedor, e nenhuma variante renderizava crédito.
Quem vê o post não vê a coluna do banco.

**Corrigido.** `renderShell` aceita `credito` e imprime a tira sobre a arte; a
arte do V2 passa `asset.attribution`. Licença que não exige atribuição continua sem
tira, e o registro completo (autor, licença, URL da licença, estado da verificação,
e se o crédito foi impresso) é gravado nos dois casos.

**Lição.** Requisito de licença é requisito de RENDER, não de schema. Gravar o autor
prova diligência e não cumpre a obrigação; a obrigação só é cumprida no arquivo que
sai publicado.

> **Atualização de 06/10/2026, para o Instagram.** A tira saiu da arte em
> 18/09 e o crédito foi para a legenda; desde 06/10, por regra do dono, a arte
> do Instagram não leva crédito para licença nenhuma, e a legenda leva UMA
> linha curta no fim ("Foto: Gage Skidmore (CC BY-SA 4.0)"), montada em código
> a partir do asset. A lição continua valendo no espírito (o registro em coluna
> não basta, o crédito tem de estar junto da obra publicada), e "junto da obra"
> no Instagram passou a ser a legenda. Portal e newsletter não mudaram. Ver
> "A legenda do Instagram no método do Not Journal" em `decisoes.md`.

### PENDENTE: 06/09 sem newsletter e sem posts

**O que se sabe.** Em 2026-09-06 a newsletter não saiu e os posts do pipeline antigo
também não. Ainda não investigado.

**Por que está aqui.** O dono do produto definiu isto como bloqueio obrigatório
antes de ativar o Social V2: um pipeline novo não entra em produção enquanto o
antigo tiver uma parada sem causa conhecida, porque as duas coisas dividem cron,
worker e banco, e uma causa comum não seria distinguida do ruído do lançamento.

**Onde começar.** `newsroom_runs` vazio no dia significa que a chamada não chegou à
aplicação; `failed` significa que chegou e quebrou. Foi assim que os seis dias de
agosto foram diagnosticados. Conferir também o watchdog e o alerta do Telegram, que
existem desde então justamente para este cenário.

### Hashtag descrevia a página da fonte, não o post

**Sintoma.** O primeiro preview do evergreen saiu com `#EB5 #H1B #VistoF1
#GreenCard #USCIS #ICE #CBP` num post sobre ajuste de status, e os quatro posts
do dia saíram com quase o mesmo conjunto.

**Causa.** Nenhuma daquelas hashtags foi inventada: todas estavam no texto que a
inferência recebe. O `resumo` que chega a `hashtagsDaPauta` é
`enriquecimento.texto`, e no evergreen esse campo é a PÁGINA INTEIRA do policy
manual da USCIS, que cita o sistema imigratório completo, inclusive ICE, CBP e a
Suprema Corte. A régua do módulo ("o assunto precisa aparecer no título, no
resumo, nas entidades ou na categoria") vale para uma matéria, que trata de um
assunto, e não vale para um manual, que enumera tudo.

**Corrigido.** `ResultadoDoEnriquecimento.assuntoParaHashtags`: quem tem um
resumo curado declara, e a guarda o prefere. O texto de origem continua indo
inteiro para o gerador, que é quem precisa dele. Quem não declara segue usando
`texto`, então o caminho da notícia não mudou, e há teste dos dois lados.

**No mesmo trabalho.** Duas lacunas de flexão na inferência compartilhada:
"residente permanente" não era reconhecido como green card, e "migratório" não
era reconhecido como imigração, o que deixava cinco tópicos do catálogo fora do
sinal de imigração.

**Lição.** Inferência calibrada para um tipo de fonte não se transfere para outro
tipo de fonte só porque o campo tem o mesmo nome. Quando o significado do campo
muda, quem sabe disso precisa declarar.

### Nome de arquivo fixo mais upsert: o carrossel sobrescreveria a si mesmo

**Sintoma.** Nenhum, e é por isso que está aqui. Foi encontrado antes de rodar.

**Causa.** `congelarArtefato` grava `social-v2.png` num caminho que já é único
por post, e `subirPngParaStorage` usa `upsert: true`. Congelar N slides num laço
sobre essa função faria os seis slides do mesmo post gravarem no MESMO objeto: o
último venceria, os seis registros do manifesto apontariam para ele, e cinco dos
seis hashes divergiriam na publicação. O post não sairia errado, simplesmente
nunca sairia, e o motivo apareceria como `SOCIAL_ARTIFACT_HASH_MISMATCH` sem nada
explicando por quê.

**Corrigido.** `congelarCarrossel` põe o índice no nome (`social-v2-01.png`), e o
teste de artefato confere que N slides produzem N hashes distintos.

**Lição.** Caminho determinístico com upsert é uma decisão que assume UM arquivo
por chave. Quando a quantidade por chave deixa de ser um, a chave precisa mudar
junto, e reaproveitar a função de um item num laço é exatamente onde isso passa.

### PENDENTE: PROPORCAO_MINIMA e PROPORCAO_MAXIMA estão mortas e erradas

**O que.** `artefato.ts` declara `PROPORCAO_MINIMA = 0.8` e
`PROPORCAO_MAXIMA = 1.91` com o comentário "proporções que a Meta aceita no
feed", e **nenhum código as usa**. `conferirArte` só confere se largura e altura
são maiores que zero.

**Por que não foram ligadas.** O canvas do projeto é 1080x1440, ou seja 0.75, que
é MENOR que o mínimo declarado. Ligar a verificação recusaria todas as peças,
inclusive as que já publicaram com sucesso. O número está desatualizado: o
Instagram passou a aceitar 3:4 no feed.

**O que fazer.** Ou corrigir o mínimo para 0.75 e então ligar a verificação, ou
apagar as duas constantes. Deixá-las declaradas e não usadas é o mesmo padrão do
incidente de `escolherUrlPublicavel`: dá a impressão de que o caso está coberto.

### A mesma regra em três cópias, e a linha gravada mentindo

**Sintoma.** A edição de 16/09 publicou e o post saiu no desenho novo, mas a
linha em `social_posts` dizia `content_json.arte.variante = "fullbleed_portrait"`,
que é o desenho antigo. Vinte minutos de diagnóstico foram gastos investigando
um post que estava correto.

**Causa.** A regra "qual variante desenha a capa" existia em três lugares:

1. `social/arte.ts`, decidindo o desenho de verdade
2. `social-posts-store.ts`, decidindo o que gravar no `content_json`
3. `instagram/carga-v2.ts`, conferindo se os dois concordam

Ao trocar o desenho para a gramática de jornal, só a primeira mudou. A segunda
passou a gravar um nome que não correspondia à peça, e a terceira, que existe
justamente para pegar linha contraditória, comparava duas cópias velhas entre si
e não acusava nada.

**Corrigido.** `varianteDaCapa(comFoto)` é a única regra, e os três a chamam. A
conferência passou a acusar de verdade: ela reprovou as fixtures antigas assim
que a regra mudou, que é exatamente o comportamento esperado dela.

**Lição.** Campo que descreve uma decisão sem TOMAR a decisão é campo que mente,
e mente em silêncio. E conferência que guarda a própria cópia da regra não
confere a regra: confere se as duas cópias envelheceram juntas.

### A régua lia uma chave e o banco gravava outra

**Sintoma.** Nove posts perenes sobre três assuntos em quatro dias: ajuste de
status, processo consular e a comparação entre os dois, todo dia, com ângulos
diferentes. Nenhum título repetido, e o feed parecendo um disco riscado.

**Causa.** O evergreen guarda a identidade em `story_id`, no formato
`evg:<tópico>:<ângulo>`, e a janela de repetição procura por `evg:<tópico>`. Só
que quem gravava `topic_id` era `topicoDaPauta`, a regra da NOTÍCIA, que olha o
texto e devolve `programa:eb5`. Os nove posts tinham o mesmo `topic_id`.

O cooldown do par funcionava, porque ele usa `story_id` e a chave casava. A
janela do tópico nunca disparou porque as duas chaves nunca se encontravam.

**Corrigido.** A gravação passou a usar a chave que a régua lê, e o teste liga
as duas pontas que o código separava: o que o adaptador produz e o que a seleção
consulta.

**Lição.** Regra que consulta uma chave e grava outra não protege nada, e ainda
parece protegida. Quando uma guarda existe e o defeito acontece assim mesmo,
conferir se os dois lados falam da mesma chave vem antes de suspeitar da regra.

### A mesma foto em quatro posts, e duas causas somadas

**Sintoma.** `pexels-photo-3751006` ilustrou quatro posts em três dias, e
`pexels-photo-6358834` ilustrou dois.

**Causa 1: a busca pedia uma foto só.** `per_page=1` no Pexels e no Unsplash.
Busca determinística com um único resultado devolve sempre a mesma foto para a
mesma consulta.

**Causa 2: ninguém guardava o que já tinha saído.** A biblioteca interna existe
e tem janela de dias, mas indexa por ENTIDADE. A foto do banco conceitual é
escolhida por CONCEITO, então nunca disputa a mesma chave, e o código ainda a
excluía explicitamente do registro na biblioteca.

**Causa 3, que apareceu ao consertar.** O conjunto de "já usadas nesta edição"
era criado dentro de cada chamada do resolvedor, então cada pauta tinha o
próprio conjunto vazio: o dedupe do dia não deduplicava nada, e dois posts do
mesmo dia saíram com a mesma foto.

**Corrigido.** A busca pede quinze e pula as que já saíram, por identidade sem
os parâmetros de entrega, já que a mesma foto vem com URLs diferentes conforme o
tamanho. A memória lê `content_json.visual` em `social_posts`, o mesmo lugar que
registra o que foi ao ar. E o conjunto do dia passou a ser um só para o ciclo.

**Lição.** Guarda que indexa por uma dimensão não alcança o que é escolhido por
outra. E conjunto de deduplicação criado dentro do laço é o mesmo que não ter.

### Medida relativa contra pai sem altura definida, duas vezes no mesmo dia

**Sintoma 1.** A manchete do post crescia sem limite e subia por cima da bolha.
`max-height: 22%` estava declarado e não fazia nada.

**Sintoma 2.** A foto da manchete do portal virou 1061px de altura depois que eu
troquei altura fixa por `h-full`.

**Causa, a mesma nos dois.** Porcentagem e `h-full` só resolvem contra pai com
altura DEFINIDA. Com pai de altura automática, `max-height:22%` computa como
`none` e `h-full` vira a altura natural do conteúdo, que no caso era uma foto de
3909x5863.

**Por que importa mais que o pixel.** No primeiro caso havia um script que
encolhe o texto enquanto ele não couber, e ele mede `clientHeight`. Com a caixa
de altura automática, `clientHeight` é a altura do próprio conteúdo: a condição
nunca é verdadeira e o script nunca encolhe nada. A ferramenta existia,
executava e não fazia efeito.

**Corrigido.** Faixa com topo e base fixos no primeiro caso, proporção fixa no
segundo. A caixa passa a existir antes do conteúdo.

**Lição.** Antes de usar percentual ou `full` em altura, perguntar de quem ela é
percentual. E ferramenta de ajuste que mede caixa precisa de caixa medível.

### Estilo fora de layer vencia toda utilidade de cor do site

**Sintoma.** O menu do portal saía com texto preto sobre azul-marinho, e a
classe `text-white/80` estava no componente.

**Causa.** `globals.css` declara `a { color: inherit }` FORA de layer, depois do
`@import "tailwindcss"`. Estilo sem layer vence estilo em layer independente de
especificidade. O efeito não era só o menu: **nenhuma classe de cor do Tailwind
funcionava em link nenhum do site**, e todo link herdava a cor do pai em
silêncio.

**Corrigido.** A regra entrou em `@layer base`. A intenção continua, e agora uma
classe consegue dizer outra coisa.

**Lição.** Em Tailwind 4, CSS escrito solto depois do import não é "um ajuste
pequeno": é uma regra que ganha de todo o resto. Medir a cor computada no
navegador custa dez segundos e teria apontado a causa direto.

### O portal nascia vazio a cada deploy, e se curava sozinho

**Sintoma.** O dono abriu o site depois de um deploy e não havia notícia
nenhuma. Minutos depois, havia.

**Causa.** A home era pré-renderizada no build com revalidação de cinco minutos,
e **o build na VPS não tem as variáveis do banco**: o EasyPanel injeta o
ambiente em execução, não na construção. A leitura falhava, o `catch` devolvia
lista vazia, e a página nascia sem matéria.

**Por que é pior que falhar.** Ela se curava na primeira visita depois dos cinco
minutos. O defeito aparecia para quem chegasse primeiro e sumia antes de alguém
conseguir olhar.

**Corrigido.** A home renderiza por requisição. O sitemap nasceu já assim, pelo
mesmo motivo.

**Lição.** Página que depende de banco e é gerada no build assume que o build
alcança o banco. Aqui ele não alcança, e o `catch` que protege a página de cair
é o mesmo que transforma a falha em página vazia plausível.

### Sitemap que responde 500 é pior que sitemap ausente

**Sintoma.** `/sitemap.xml` com HTTP 500 e `RangeError: Invalid time value`.

**Causa.** O campo `date` do artigo vem formatado para leitura, no estilo
"16 de set. de 2026". `new Date()` disso devolve Invalid Date, e o Next chama
`toISOString()` ao montar o XML.

**Corrigido.** A data só entra quando é uma data, e falha de leitura devolve as
páginas fixas em vez de derrubar a rota.

**Lição.** O rastreador lê 500 no sitemap como problema do site, não do arquivo.
Em rota de infraestrutura de busca, degradar vale mais que estar completo.

### O domínio imigra.us nunca apontou para a aplicação

**O que.** `imigra.us` devolve 114 bytes de página de estacionamento do
registrador, com um redirecionamento para `/lander`. A aplicação está em
`casaloti.ia.br`.

**Por que está aqui.** Isso consumiu meia hora de diagnóstico de "o site está
sem notícia": estávamos olhando endereços diferentes. Quando o relato não bate
com a medição, conferir PRIMEIRO se os dois lados falam da mesma URL.

### 16/09: QA 98, sem alucinação, e a edição barrada mesmo assim

**Sintoma.** O ciclo rodou inteiro, 9 minutos, e foi barrado por
`UNGROUNDED_EDITORIAL_CLAIM` em quatro conclusões. O detalhe, agora gravado no
banco, mostrou o que três dias de discussão não tinham mostrado:

```
QA 98 | alucinação: não | reparos: 2
[conclusão impacto] "Estudantes e visitantes de intercâmbio afetados
  ACOMPANHAM o adiamento antes de uma possível mudança na duração do status"
  -> o pacote identifica os grupos abrangidos e o adiamento, mas não informa
     que eles acompanham o adiamento.
```

As quatro conclusões eram **a mesma frase reescrita pelo laço de reparo**, e a
objeção era sempre a mesma forma.

**O auditor estava certo.** Nenhuma fonte oficial afirma o que as pessoas estão
acompanhando: ela fala de regra, prazo e decisão. "Estudantes acompanham" é
afirmação sobre comportamento de terceiros, e não há pacote factual que a
sustente.

**Quem estava errado era a instrução.** O campo `practical_impact` pedia, com
todas as letras, "o que a pessoa precisa fazer ou **observar**". A redação
obedecia, e a régua recusava. O reparo não salvava porque ele reescrevia
mantendo o verbo: o verbo era o que a instrução pedia.

**Corrigido sem tocar na régua.** A instrução passou a pedir o EFEITO da regra
sobre as pessoas, que está na fonte, e a proibir afirmação sobre o que elas
fazem, acompanham, observam ou esperam. E oferece a saída, porque proibir sem
mostrar o caminho deixa o modelo sem opção: para falar com o leitor, fale COM
ele ("se você está com F-1, o prazo antigo continua valendo"), que é
endereçamento e não afirmação sobre terceiros.

**Lição.** Quando uma guarda reprova todo dia com nota alta e sem risco de
alucinação, o suspeito não é a guarda: é a instrução que fabrica o que ela
recusa. E laço de reparo não conserta contradição entre instrução e guarda, só
a repete com sinônimos.

### O webhook do CORE reinicia em 1 segundo, e isso não é um deploy

**Medido em 16/09/2026**, em três disparos. O processo do worker nasce sempre
UM segundo depois do POST no webhook, e nenhum segundo processo aparece nos
cinco minutos seguintes. Um clone mais build não acontece em um segundo: o que
aquele hook faz é reiniciar o contêiner com a imagem que já estava lá.

O webhook do WEB se comporta como o esperado: o `next-server` nasce de 40 a 50
segundos depois do disparo, que é o tempo do build.

**Por que não travou nada.** A arte é renderizada no contêiner WEB desde que o
artefato passou a ser congelado no momento da aprovação (está no cabeçalho do
`Dockerfile`). O worker baixa o arquivo aprovado e confere o SHA-256. Mudança
de gramática visual, de manchete e de composição da edição entra pelo WEB.

**O que fazer.** Não use a idade do processo do worker como prova de deploy do
core: ela prova reinício, não código novo. Para o worker, a prova é
comportamento observado (uma peça publicada depois da mudança) ou a tela do
EasyPanel.

### O build de produção quebrou, e o contêiner antigo continuou no ar

**Sintoma.** Deploy disparado nos dois serviços. O worker reiniciou dois minutos
depois do clone; o web não reiniciou nunca. O código novo estava no disco dos
dois, e o processo do web era mais velho que o clone.

**Por que isso é perigoso.** O EasyPanel mantém o contêiner anterior quando o
build falha, então o site continua no ar, respondendo 200, servindo o código
velho. Não há erro visível em lugar nenhum que este projeto alcance: o log do
build está no contêiner, e o usuário `deploy` não tem docker. O sinal é
indireto, e é sempre o mesmo: processo mais velho que o clone.

**Causa.** Um campo novo no schema, `inset_image_url`, declarado como
`z.string().optional().default("")`. O `.default()` torna o campo obrigatório no
tipo de SAÍDA do schema, e todo literal de slide já existente no repositório
deixou de compilar.

**O erro de método, que é o maior.** Eu rodei `tsc --noEmit` e **filtrei a saída
pelos arquivos que eu tinha editado**. O erro estava em `AdminCarouselDesignManager.tsx`
e em `sample-data.ts`, que eu não tinha tocado e por isso não apareciam no meu
grep. Verificação cuja saída é filtrada por expectativa não é verificação: ela
confirma o que já se acredita.

**Corrigido.** O campo perdeu o `.default()`, e quem lê já tratava ausência com
`?? ""`. E `npm run build` passou a ser parte do fecho, antes do deploy, porque
o `next build` roda o type check do projeto inteiro e o `vitest` não.

**Lição.** Filtrar a saída de um verificador pelos arquivos que você mexeu é o
mesmo que não rodar o verificador. E `.default()` num schema não é conveniência:
ele muda o contrato de saída para todo mundo que constrói o objeto.

### 14/09, segundo ato: o bloqueio que diz quantas e não diz quais

**O que.** Com a releitura em produção, o ciclo de recuperação viveu 9min19s em
vez de 7 segundos, passou por coleta, seleção e redação inteira, e foi barrado
no portão editorial:

```
Edição bloqueada depois de 2 tentativa(s) de correção (QA 86)
UNGROUNDED_EDITORIAL_CLAIM em 2 conclusão(ões)
```

**O problema não era o portão, era a cegueira.** O trecho reprovado existia,
montado em `DetalheDoBloqueio` e anexado ao erro, e ia inteiro para
`console.error` dentro de um contêiner que ninguém alcança sem docker. No banco
sobrava a contagem. Três dias discutindo a mesma guarda sem nunca ver a frase.

Contagem não distingue as duas hipóteses, e elas pedem ações opostas: ou o texto
inventou, ou a régua apertou. Afrouxar sem saber qual é publicaria alucinação.

**Corrigido.** `resumoDoBloqueio` entra em `error_message` junto da falha, com o
trecho e o motivo de cada conclusão reprovada, antes da linha do stack: a coluna
é cortada em 2000 caracteres, e o que o corte pode comer tem que ser a parte que
menos responde. O dry run local imprime o mesmo detalhe.

**O dado que mudou o diagnóstico.** Um dry run local minutos depois, mesmas
fontes, passou com QA 100/100. O bloqueio foi variação daquela redação, não
defeito sistemático. Sem isso eu teria mexido na régua por causa de um sorteio.

**Lição.** Portão que decide não publicar precisa gravar POR QUE, com o texto na
mão. Diagnóstico que só existe em log de contêiner inalcançável é diagnóstico
que não existe.

### 14/09: consertei o caso, e o problema andou uma casa

**Sintoma.** O ciclo morreu de novo sete segundos depois de começar, um dia
depois da correção:

```
RUN_FAILED: Falha ao carregar fontes do projeto: Gateway Timeout
```

**Causa.** Em 13/09 a falha foi em `getProjectById` e eu blindei **aquela**
leitura com uma segunda tentativa. Em 14/09 a mesma classe de falha bateu na
leitura seguinte, `getProjectNewsSources`, que não tinha proteção nenhuma.

São três leituras no começo do ciclo, cada uma capaz de custar newsletter,
artigo e post sozinha: projeto, fontes do projeto e histórico editorial. As três
já falharam ao menos uma vez nesta semana.

**Por que o gateway estoura sempre às 09:03.** Medido: a PRIMEIRA consulta do dia
leva 2,2s e as seguintes 0,6s. O último tráfego é o cron do Sistema PROMPT às
23:00, então às 09:03 o banco está há dez horas ocioso e a conexão está fria.

**Corrigido.** `leitura.ts` com `LeituraFalhou` e `comRetentativa`, aplicado às
três. Releitura é segura aqui porque são leituras puras: reler não grava, não
cobra e não duplica; o único custo é latência. Indisponibilidade real continua
derrubando o dia, porque as tentativas acabam e o erro sobe com o motivo.

Só falha de leitura é relida. "O projeto não tem fonte habilitada" é
configuração: a resposta seria a mesma e repetir só atrasaria o alerta.

**Lição.** Corrigir o caso quando o defeito é da classe compra um dia. Quando a
mesma falha aparece duas vezes em pontos diferentes, o conserto certo é no
padrão, não no ponto.

### 13/09: "projeto não encontrado" sobre um projeto que existe

**Sintoma.** O ciclo diário morreu **sete segundos** depois de começar. Zero post,
zero edição. A linha em `newsroom_runs` dizia:

```
RUN_FAILED: Projeto 00000000-0000-4000-8000-000000000001 não encontrado.
```

**O projeto existia e estava ativo.** Conferido no banco no mesmo dia.

**Causa.** `getProjectById` fazia `if (error || !data) return null`. Erro de
leitura do Supabase e linha ausente viravam a mesma resposta, e
`requireActiveProject` anunciava "não encontrado". Naquela madrugada o Supabase
vinha dando `Gateway Timeout` intermitente, visto também numa leitura da
biblioteca visual e numa do histórico editorial.

**Por que importa mais que o dia perdido.** A mensagem mandava procurar o defeito
na configuração, que estava certa. Os dois casos pedem reações opostas: projeto
ausente é configuração e ninguém deve tentar de novo; leitura falhou é
infraestrutura e tentar de novo resolve.

**Corrigido.** `LeituraDoProjetoFalhou` separa os dois, e `requireActiveProject`
faz UMA segunda tentativa, só para falha de leitura. É a primeira coisa que o
ciclo faz, e um soluço de rede ali custa o dia inteiro. Projeto ausente não é
tentado de novo.

**O que salvou o diagnóstico.** A linha `failed` em `newsroom_runs`, criada no dia
anterior. Sem ela, 13/09 teria sido mais um dia em branco indistinguível de cron
morto, e a investigação começaria do zero pela quarta vez.

**Lição.** `if (error || !data)` é um colapso de dois estados num só, e o estado
que some é sempre o que tem conserto. Toda leitura cujo `null` decide um fluxo
precisa distinguir "não achei" de "não consegui olhar".

### 10/09 sem edição: o cron disparou, e a falha apagou a própria evidência

**Sintoma.** Nenhuma linha em `newsroom_runs` no dia 10/09/2026, nenhuma edição,
nenhum artigo, nenhum post. A leitura imediata, de novo, era cron morto.

**Não era, e desta vez o cron foi cercado inteiro.** Crontab instalado no usuário
`deploy`, daemon `active` e `enabled`, fuso do servidor em UTC, linha
`3 9 * * *` (09:03 UTC = 06:03 America/Sao_Paulo), endpoint certo, método POST,
segredo no header. O log do cron tem a chamada de 10/09 às 09:03:01 com resposta
`{"ok":true,"accepted":true}`. Sem DNS, sem rede, sem 401, sem 404, sem 5xx.

**E a redação rodou.** 109 candidatas classificadas e persistidas em
`news_candidates` naquele dia, 5 aprovadas pela linha editorial, portanto acima
do mínimo de 2. Depois disso, silêncio.

**Causa.** `newsroom_runs` é gravado UMA vez, no fim do caminho de sucesso
(`created_at` igual a `finished_at` em todas as 21 linhas da tabela). Qualquer
exceção entre a aprovação editorial e a escrita de `news_editions` apaga a
própria evidência. No trecho existe um portão que decide não publicar e sinaliza
por `throw`: o bloqueio do QA quando a guarda está em `enforce`.

É a lição de 06, 07 e 08 de setembro com outro rosto. Naquela vez a correção foi
gravar antes de sinalizar, e ela alcançou só o mínimo de pautas
(`registrarDiaSemEdicao`). O resto do caminho continuou saindo por exceção.

**Corrigido.** `registrarFalhaDaRedacao`: `runNewsroom` virou um invólucro que
grava um run `failed`, com o motivo, e repassa o erro. Não muda decisão nenhuma
e não engole erro nenhum. `failed` já está no CHECK da migration original, e a
chave leva a hora da falha porque `idempotency_key` é UNIQUE global.

**O que continua não sendo possível.** Ler o log do contêiner: o usuário `deploy`
não está no grupo `docker` e não tem sudo, e a base do EasyPanel não é acessível.
Por isso a evidência precisa estar no banco, e não no log.

**Lição.** A correção de um portão que sinaliza por exceção não vale para os
outros portões do mesmo trecho. Enquanto a linha do run nascer só no fim do
sucesso, todo caminho de erro é invisível por construção, e cada gate novo
reintroduz o mesmo buraco.

### A rota chamada dry-run criava publicação de verdade

**Sintoma.** Nenhum, e foi encontrado ao preparar a validação do rollout.

**Causa.** `dryRun` governava a newsletter, o portal e o Listmonk, e parava ali.
No social quem decidia era só `SOCIAL_PIPELINE_V2`. Com a flag em `enforce`, um
dry-run de `/api/admin/newsroom/run` percorria o pipeline inteiro: gerava copy,
resolvia imagem, congelava artefato no Storage e gravava linha `scheduled` em
`social_posts`. O worker publicaria aquilo no perfil.

**Corrigido.** `modoSocialParaOEnsaio`: em ensaio o canal social é rebaixado
para `dry_run`. O rebaixamento só desce, porque ensaiar não pode LIGAR um
pipeline que o operador desligou, e fora do ensaio devolve `undefined`, para o
caminho do cron continuar lendo a flag.

**Por que não bastava mexer na variável de ambiente.** Era essa a intenção
inicial: pôr o canal em `dry_run` no EasyPanel durante a validação e devolver
depois. Garantia que depende de alguém lembrar de reverter uma flag não é
garantia, e o teste da validação é exatamente o caminho onde o erro seria caro.

**Lição.** Quando um parâmetro de segurança existe há tempo e um consumidor novo
aparece, a pergunta não é se o parâmetro existe: é se o consumidor novo o lê. O
social nasceu depois do `dryRun` e nunca o recebeu.

### O desenho do painel vencia a capa nova, e só quando havia foto

**Sintoma.** Nenhum, e por pouco. A capa de carrossel foi aprovada olhando as
renderizações sem foto. Ao renderizar a primeira com foto, ela não apareceu: saiu
a capa antiga.

**Causa.** `assembleSlide` dá precedência total ao layout desenhado no painel, e
`resolveLayout` foi consultado para o par (noticia, cover). `diagnosticarLayout`
recusa o desenho quando não há bloco de imagem para a foto recebida, então **sem
foto** o desenho caía e a variante de código assumia; **com foto** o desenho
passava a valer e a capa de carrossel nunca era desenhada.

O efeito seria uma capa aprovada que some exatamente no dia em que há imagem,
que é o dia em que ela deveria estar melhor.

**Corrigido.** `usaDesenho` passou a exigir também `estiloDaCapa !== "carrossel"`.
O desenho salvo posiciona manchete, marca e foto do jeito da notícia, e a capa do
carrossel é outra peça de propósito.

**Lição.** Precedência condicional é pior que precedência fixa para quem revisa:
o caminho em que o desenho vence só aparece quando a condição bate, e a revisão
visual foi feita justamente no caminho em que ela não batia. Ao dar a uma peça
uma variante nova, verificar os DOIS estados da condição, não só o que está à mão.

### Crase dentro do CSS, cinco vezes, e a trava que faltava

**Sintoma.** `TransformError` do esbuild apontando uma linha distante da causa, e
numa das vezes o render simplesmente não aconteceu.

**Causa.** `BASE_CSS` é template literal. Escrever o nome de uma classe entre
crases num comentário do CSS encerra a string ali.

**Por que merece entrada própria.** Isto já estava documentado duas vezes neste
arquivo, e aconteceu mais três. Documentação não impediu a repetição porque
depende de alguém lembrar no momento exato de escrever o comentário.

**Corrigido.** `css-sem-crase.test.ts` varre os literais de estilo procurando
crase solta, e inclui um caso que prova que a varredura acusaria o erro de
verdade. Sem esse caso, um teste que nunca acusa nada é indistinguível de um
teste que não confere nada, que é a lição do auditor semântico com zero recusas.

**Lição.** Quando a mesma lição escrita falha três vezes, o problema não é a
lição: é o formato dela. Conferência mecânica não depende de memória.

### comporFeedDoDia tinha teste e não tinha chamador

**O que era.** `evergreen/compositor.ts` exportava `comporFeedDoDia`, com quatro
`it()` cobrindo prioridade da notícia e teto do dia, e o único chamador era o
próprio teste: em produção a composição News + Evergreen acontecia em
`pipeline-v2.ts`, montando `[...noticia, ...extras]` direto.

**Por que importava.** É o padrão registrado no incidente do Google News: função
de guarda escrita e não chamada é pior que função ausente, porque o teste prova
uma coisa que não acontece.

**FECHADO.** `pipeline-v2.ts` chama `comporFeedDoDia`, a concatenação solta saiu,
e o log do dia imprime a decisão do compositor. A auditoria que fechou isto
encontrou algo maior no mesmo lugar: o canal Evergreen era inalcançável a partir
do cron, porque ninguém passava a opção `evergreen` para `rodarSocialDoDia`.
`SOCIAL_EVERGREEN_V2=enforce` não teria produzido nada. Agora quem decide é a
flag, dentro da função, e há teste que roda o entrypoint sem passar a opção.

### Campo validado e campo impresso não eram o mesmo campo

**Sintoma.** Nenhum, e foi encontrado por revisão adversarial antes de publicar.

**Causa.** `copy.destaque` era campo morto no render: a capa estática o ignora e
seta `highlight_text: ""`. O carrossel criou o primeiro consumidor de render dele,
como título do slide de fechamento. Só que a guarda ancora `copy.headline` e
`montarLegenda(copy)`, e `montarLegenda` não inclui `destaque`. Resultado: um
destaque com número inventado ia congelado para a Meta sem nenhuma conferência,
no último slide, em três de cada quatro posts (o slide de fechamento existe
sempre que há CTA).

**Pior que o defeito.** O comentário que eu mesmo escrevi afirmava o contrário do
que o código fazia: "a manchete mais o destaque, que já existem na copy, já são
ancorados pela guarda". Um comentário errado é pior que comentário ausente,
porque ele encerra a investigação de quem for olhar depois.

**Corrigido.** O destaque só vai para a arte se for trecho LITERAL da manchete, que
é o que o prompt já pedia e ninguém conferia: trecho de texto ancorado está
ancorado. Quando não é, a peça sai com a manchete inteira, e a guarda aponta.

**Lição.** Ao dar a um campo o seu primeiro consumidor de RENDER, a pergunta não é
se ele existe: é por qual conferência ele passa. Campo que ninguém imprimia não
tinha por que ser validado, e passar a imprimi-lo é mudar o contrato dele.

### A verificação de número era verificação de substring de dígito, e depois de sentido

**Sintoma.** Nenhum visível. Medido na revisão adversarial do carrossel.

**Causa.** As três buscas de `numeroSustentado` eram `palheiro.includes(...)` sem
fronteira. Com a fonte dizendo "Foram 1540 pedidos", o texto "a espera chega a
540 dias" passava, porque "540" está dentro de "1540". Com "$1,440", passava "a
taxa é 440 dólares".

É grave em qualquer pauta e pior no conteúdo permanente, onde o palheiro é a
página inteira de um manual oficial: número de seção, de formulário e de taxa em
profusão, cada um servindo de âncora livre para um prazo que ninguém escreveu.

**Corrigido.** A busca exige fronteira de dígito. A comparação por dígitos puros
continua existindo, então "1.440" segue sustentando "1,440" e "1440".

**FECHADO na rodada do release candidate.** Número de norma citado na fonte
ancorava prazo inventado: com "INA 245(a)" no material, "o processo leva 245 dias"
passava, porque ali o 245 é um número solto de verdade. Fronteira de dígito não
resolve isso; o que resolve é ler o PAPEL do número.

`numeros-com-sentido.ts` classifica cada número pela vizinhança dele em nove
tipos, e a compatibilidade passou a exigir valor E tipo. A regra que fecha o
furo: identificador jurídico, de formulário ou de seção nunca sustenta
quantidade, duração, percentual ou moeda, nas duas direções. O teste que afirmava
o limite mudou de propósito, que era o que o comentário dele previa.

**Segundo limite, também FECHADO, e por reúso.** Slide de prosa puramente
qualitativa voltava com zero claims conferidas e zero bloqueios, ou seja aprovado
sem que nada nele tivesse sido verificado. A ancoragem determinística confere
número, data e nome próprio; afirmação sem nenhum dos três não tem o que
conferir.

Não foi criado verificador novo. `auditarClaims`, em `claims-semanticas.ts`, já
fazia exatamente isso para a newsletter: uma chamada para uma lista de pares
(pacote, texto), com índice por item. O carrossel manda um slide por índice e
recebe a rastreabilidade de graça. O enum de claim ganhou "escopo", e a instrução
que o descreve entra no prompt só de quem pede, para o prompt da newsletter
continuar byte a byte o que era.

**A parte que quase virou um terceiro limite.** O benchmark detectou 40 claims e
reprovou zero, e esse número podia significar duas coisas opostas: a copy está
bem ancorada, ou o auditor nunca diz não. `provar-auditor.ts` manda nove pares
deliberadamente errados numa chamada e confere os dois lados. Nove de nove: as
sete amplificações reprovadas com motivo escrito, a paráfrase fiel e a ressalva
aprovadas.

**Lição.** Uma guarda que confere três classes de coisa não é uma guarda de
veracidade, e o prompt não pode prometer o que ela não entrega. E métrica de
guarda que dá zero precisa de um teste que produza um não, senão "zero" e
"desligado" são indistinguíveis.

### 16/09: a regra contra pauta repetida entrou e a edição saiu repetida mesmo assim

**Sintoma.** A edição publicada em 16/09 tinha quatro pautas, e três contavam o
mesmo adiamento da regra de Duration of Status. O teto por acontecimento tinha
sido implementado horas antes, com teste passando.

**Causa raiz.** O teto agrupava por `impressaoDoAcontecimento`, que é igualdade
EXATA de ator, lugar e tipo de evento, normalizados. Três escritórios de
advocacia descrevendo a mesma liminar escrevem "Court", "DHS" e "District
Court", e termos como "postponed", "preliminary injunction" e "rule ending
duration of status". Nenhuma chave colidia com nenhuma outra, então a regra
rodava e não agrupava nada. O teste passava porque a fixture dava o mesmo
`acontecimento` às três pautas, que é justamente o caso que a realidade não
produz.

**O que mediu.** Os 14 aprovados daquele dia, 91 pares, com os vetores que já
estavam gravados em `news_candidates.embedding`:

| par | cosseno |
|---|---|
| mesma liminar, murthy x klasko | 0.892 |
| mesma liminar, murthy x ogletree | 0.808 |
| mesma sessão do STF, dois ângulos | 0.793 |
| mesmo dia de decisão de juros | 0.743 |
| primeiro par de fatos DISTINTOS | 0.563 |
| mediana dos 91 pares | 0.214 |

**Correção.** `comporEdicao` passou a comparar, além da impressão, o vetor da
pauta contra o das que JÁ ENTRARAM na edição, com limiar em 0.70
(`EDITORIAL_LIMIAR_AGRUPAMENTO`). Reaplicado ao pool daquele dia, a edição sai
com quatro fatos diferentes em vez de um fato quatro vezes.

**Lição, e ela é de método.** Fixture que constrói o caso pela chave que o
código usa não testa o código, testa a fixture. O caso real chega com a chave
DIFERENTE, que é o motivo de o problema existir. Quando a regra é "reconhecer a
mesma coisa escrita de outro jeito", o teste tem que escrever de outro jeito.

### O teto da manchete era da arte antiga, e o produto pedia o dobro

**Sintoma.** As capas saíam com manchete curta e vaga ("Corte adia regra de
prazo"), sem número, sem prazo e sem dizer quem é afetado. Nada estava
quebrado: o sistema entregava exatamente o que estava escrito.

**Causa raiz.** Três números em desacordo, nenhum deles revisado quando a
gramática visual mudou. O prompt pedia "de 3 a 10 palavras", a guarda recusava
acima de 12 com o comentário "é o limite da arte, três linhas", e as capas de
referência que o produto persegue têm 11, 15 e 16 palavras, de 61 a 116
caracteres. O limite era real no desenho ANTERIOR. Na gramática de jornal a
faixa da manchete tem topo e base fixos e o corpo do tipo é decidido pelo
navegador entre 74px e 40px: 130 caracteres cabem em cinco linhas legíveis,
verificado renderizando.

**Correção.** `FORMA_DA_MANCHETE` e `REGRA_DA_MANCHETE` passaram a morar em
`social/manchete.ts`, lidos pelos dois prompts e pela guarda. A faixa virou 6 a
18 palavras e 45 a 130 caracteres, e a regra ensina a forma de duas partes que
a referência usa.

**Lição.** Limite copiado de um desenho que não existe mais é limite inventado.
Quando o layout muda, os números que falam dele têm que ser medidos de novo, na
arte nova, ou eles continuam decidindo o produto sozinhos. E limite que o
prompt e a guarda enunciam diferente é sempre um dos dois errado.


### A frase robótica não era do modelo: eram nove instruções pedindo ela

**Sintoma.** O dono leu a edição e disse que todo bloco terminava dizendo que a
fonte não informou alguma coisa, e que "parece que existe alguma trava que está
tornando a linguagem robótica". Três das quatro pautas tinham a frase.

**Causa raiz.** Não era tique de modelo. A frase estava pedida em NOVE lugares,
e blindada em dois:

| onde | o que fazia |
|---|---|
| `pacote-factual.ts:58` | o extrator produzia a lista de lacunas de cada pauta |
| `pipeline.ts:189`, `:353`, `:358` | três instruções mandando escrever que a fonte não divulgou |
| `pipeline.ts:359` | o exemplo do que é CERTO trazia a frase pronta, literal |
| `pipeline.ts:688` | o reparo convertia afirmação sem lastro em ressalva |
| `pipeline.ts:519` | o auditor de QA: dizer que a fonte não informou é correto, não é defeito |
| `claims-semanticas.ts:107` | o auditor semântico: ignore, é ressalva e é desejável |
| `projects.editorial_prompt_extra` | "na dúvida, escreva o fato e diga que o órgão não divulgou o detalhe" |

As duas últimas linhas são a trava de verdade: com os dois auditores isentando a
frase, ela nunca entrava na lista de reparo, e o laço ainda a reinseria.

**O que quase deu errado.** Tirar a frase sem mais nada teria repetido o
incidente dos cinco dias: a ressalva era a ÚNICA saída autorizada diante de uma
lacuna, e sem ela o modelo só tinha completar o vazio (bloqueia por lastro) ou
escrever hedge (bloqueia por escopo). Foram necessárias, na mesma mudança: a
autorização explícita de SILÊNCIO em todos os campos, a reescrita do prompt de
reparo, e a troca do apontamento `LOW_READER_RELEVANCE` em `leitor.ts`, que
pedia "o que essa pessoa deve fazer ou observar" enquanto o prompt proibia isso
com a palavra NUNCA. O texto ruim era o ponto de equilíbrio entre duas réguas
empurrando em direções opostas.

**A régua que desfazia a mudança todo dia.** `MARCAS_DE_EXPLICACAO`, em
`leitor.ts`, só reconhecia explicação escrita no registro formal. Um texto leve
que explicasse em fala caía em `LEGAL_JARGON_OVERLOAD`, ia para o reparo, e o
reparo devolvia o aposto jurídico, porque era esse o exemplo no prompt de
correção. Foram acrescentadas marcas de fala, e as candidatas boas demais ("é
o", "é a") ficaram de fora: numa janela de 160 caracteres elas aparecem em
quase toda frase, e a régua parava de apontar qualquer jargão.

**Lição.** Antes de mudar o TOM de um sistema com auditores, procure todas as
instruções que pedem o comportamento atual, e confira se alguma guarda o declara
desejável. Guarda que isenta um comportamento é o que torna a regressão
invisível: se a frase voltar daqui a três dias, nada acusa.

### O `next build` pegou o que 1462 testes não pegaram, de novo

**O que.** Ao acrescentar o motivo `REDUNDANT_SUBHEAD` ao tipo de achado do
leitor, a suíte inteira passou. O `next build` recusou: a guarda do carrossel
mapeia os achados do MESMO módulo para os motivos dela, e não conhecia o novo.

**Por que importa.** O erro estava certo, e apontou um erro de modelagem: a
régua do slide não deve herdar uma conferência que ele não faz. O tipo foi
separado em `MotivoDeTexto` (o que se apura olhando um texto só) e
`MotivoDeLeitor` (que inclui a relação entre duas linhas).

**Lição.** É a terceira vez que o `next build` pega o que o `vitest` não pega.
Ele não é etapa de deploy, é o type check do projeto inteiro.


### Não existe post cancelado, só rascunho

**O que.** Em 16/09/2026 dois posts agendados precisaram ser cancelados: a arte
tinha sido congelada no desenho anterior, com a marca `imigra.us`, antes de o
desenho novo subir. O `PATCH` com `status: "cancelled"` foi recusado:

```
new row for relation "social_posts" violates check constraint
"social_posts_status_check"
```

Os valores que a tabela aceita, medidos em produção, são `scheduled`, `draft`,
`published` e `failed`. O worker só pega `scheduled`, então `draft` tira o post
da fila e resolve o problema imediato.

**O que fica torto.** Um post CANCELADO e um rascunho que ninguém terminou
ficam com o mesmo status. Quem olhar a tabela daqui a um mês não distingue os
dois, e o único registro do motivo é o `error_message`, que é um campo de
falha técnica sendo usado como bilhete.

**O que fazer.** Ao cancelar, escreva o motivo em `error_message` começando com
CANCELADO, que é o que permite separar depois. E quando a tabela for alterada
por outro motivo, acrescente `cancelled` ao CHECK: `dia-sem-edicao` já usa esse
valor em `newsroom_runs`, então o vocabulário existe no projeto, só não chegou
aqui.


### A sigla PERM virou uma cidade russa, e a nota máxima dizia que estava tudo bem

**Sintoma.** Dois posts ficaram agendados em 17/09/2026 com imagem incoerente, e
o dono os retirou da fila antes de publicar. Um post sobre o programa PERM, do
Departamento do Trabalho americano, saiu com a Escola Superior de Economia da
cidade de **Perm, na Rússia**, com letreiro em cirílico. Outro, sobre audiência
de fiança depois de a Suprema Corte não ouvir um caso, saiu com um skyline
genérico de Manhattan.

Os dois registraram `semanticContextFit: 100`, a nota máxima.

**Causa 1, o homônimo.** `ehNomeProprio` manda para o Wikidata tudo que começa
com maiúscula. O adaptador do evergreen injeta o código do programa como ator
(`atores: [item.topico.programa]`), então "PERM" virou busca de entidade. A
conta do candidato russo, medida:

```
tipo reconhecido (cidade)            +70
país declarado diferente             -40
tem imagem (P18)                     +10
tem categoria no Commons (P373)      +10
rótulo idêntico ao termo             +10
                                     ---
                                      60   contra limiar 55
```

A penalidade de país foi desenhada para DESEMPATAR dois candidatos. Sem empate,
ela virou pedágio. E o bônus de rótulo idêntico é um prêmio que todo homônimo
ganha de graça, porque ser escrito igual é o que o torna homônimo.

**O erro de análise, que quase virou conserto errado.** A primeira leitura
culpou o ramo de sigla do `ehNomeProprio` (`/^[A-Z]{2,6}$/`). Medido no catálogo
inteiro: os 27 códigos de programa começam com maiúscula, então **todos passavam
pelo primeiro ramo** e nenhum dependia do segundo. Mexer só no ramo de sigla não
consertaria um único caso.

**Causa 2, o gatilho só em português.** O banco conceitual casa o tema pelo
título da FONTE, e fonte americana escreve em inglês. O tema de tribunal tinha
"corte" e não tinha "court", então a pauta da Vox não casou com nenhum dos 16
temas e caiu no padrão, que é `city skyline architecture daylight`. A consulta
certa, testada contra o Pexels, devolve o prédio da Suprema Corte nas primeiras
posições.

**Causa 3, a nota que não media nada.** `semanticContextFit` é
`conflito ? 0 : eventoEspecifico ? 30 : 100`. O `conflito` vem de um detector de
POLARIDADE em cinco eixos (alta x queda, aprovação x rejeição...) que compara
texto com texto: título da pauta contra nome do arquivo. 100 não é aprovação, é
silêncio. E nenhuma barreira do caminho abria a imagem.

**Corrigido, em quatro partes.**

1. `foraDaCobertura` em `wikidata.ts`: país declarado fora de EUA e Brasil sai da
   lista ANTES de pontuar. Veto, não desconto. Entidade sem P17 continua, porque
   ausência do campo é comum e não é evidência.
2. `ehCodigoDeProgramaOuFormulario` em `entidade-visual.ts`: código de visto e de
   formulário não vira entidade visual. Reconhece pelo FORMATO (letra colada em
   número) mais uma lista curta de siglas sem dígito. Sigla de ÓRGÃO continua
   passando: ICE, USCIS e DOL têm fachada e acervo de foto.
3. Termos em inglês nos 16 temas de `conceitual.ts`, e o casamento passou de
   substring pura para INÍCIO DE PALAVRA. A substring pura já era defeito: "ice"
   casava dentro de "justice", "police" e "service".
4. `conferencia-visual.ts`: uma chamada de modelo que ABRE a imagem e decide se
   ela sustenta a manchete. A escolha virou laço, e não carimbo: reprovou, passa
   para a seguinte; todas reprovaram, cai na bandeira.

**Medido contra a API real, com as imagens de produção:**

```
universidade em Perm, Rússia      RECUSADA  100   "texto em cirílico"
skyline de Manhattan              RECUSADA   98   "sem relação reconhecível"
sede do Census Bureau             APROVADA   99   "o órgão dos dados citados"
fachada da Suprema Corte dos EUA  APROVADA   99   "o órgão da decisão"
```

**A armadilha que só a medição real pegou.** O modelo de produção
(`gpt-5.6-luna`) responde 400 a `temperature: 0`: "only the default (1) value is
supported". Na primeira medição, quatro de quatro foram recusadas por isso,
inclusive as boas. O portão fez a coisa certa, e o resultado seria uma leva
inteira de bandeira por causa de um parâmetro de amostragem. A chamada agora é
refeita sem o parâmetro quando o erro cita `temperature`, e há teste dos dois
lados.

**Lição.** Nota que vale 100 no silêncio não é portão, é decoração: ela dá
confiança sem ter conferido nada, e foi o que fez três barreiras parecerem
quatro. E quando a régua é sobre o CONTEÚDO de uma imagem, nenhuma comparação de
texto substitui abrir o arquivo. Corolário de método: teste com stub prova a
lógica e não prova a integração. Rodar contra a API de verdade, com as imagens
que falharam, achou em um minuto um 400 que 1614 testes não achariam nunca.


### O prompt mandava escrever o que o auditor chamava de alucinação

**Sintoma.** Em 18/09/2026 a redação rodou três vezes: QA 80 reprovou, QA 76
reprovou, QA 93 passou. O dono perguntou por que duas de três, depois de
semanas de "um dia sim, outro não".

**Causa, e ela está dentro do mesmo arquivo.**

`pipeline.ts:159`, instrução ao redator:

> "Quem, entre as pessoas que leem, sente a mudança? Esse grupo TEM QUE
> APARECER no título"

`pipeline.ts:578`, instrução ao auditor de QA:

> "Marque hallucination_risk como true quando o texto ACRESCENTAR informação
> que o pacote não tem: um fato, um nome, um número, uma data, uma
> **consequência**, um **efeito**, uma comparação ou uma previsão"

Uma manda afirmar o efeito sobre pessoas. A outra chama isso de alucinação
quando a fonte não afirma. Os apontamentos reais do dia são exatamente esse
par: "usuários de robotáxi em Nevada são afetados pela expiração do limite",
quando o pacote informa o limite e não informa afetado nenhum.

**E a saída existia em um campo só.** `why_it_matters` autorizava silêncio com
todas as letras; `practical_impact`, o campo irmão no mesmo objeto JSON, não; e
o título não pode ficar vazio, então para ele não havia saída física. Pior: o
`decisoes.md` já registrava "Silêncio é resultado válido, e agora em todos os
campos", e o código nunca implementou isso. A decisão estava escrita e o prompt
seguia no estado anterior a ela.

**Havia ainda uma cota implícita.** O prompt dizia "se você deixou vazio em
mais de uma pauta da edição, reveja, porque quase sempre há efeito declarado na
fonte". Numa edição de quatro pautas isso admite silêncio em uma, e empurra
invenção nas outras três. A premissa é falsa em dias como o de 18/09, em que as
fontes só traziam regra e prazo.

**Corrigido.** O título ganhou a saída explícita, com os dois casos reais do dia
como exemplo do errado e do certo, e a regra de que entre título sem
destinatário e título com destinatário inventado o certo é o primeiro.
`practical_impact` ganhou a mesma autorização de silêncio do campo irmão. E a
cota virou o oposto: silêncio em várias pautas NÃO é erro, e forçar efeito para
cumprir cota é o que reprova a edição.

**O que NÃO foi feito, e por quê.** A primeira proposta era estabilizar a nota
do auditor com `temperature: 0` e `seed`. O projeto já mediu isso para o
classificador e registrou em `classificador.ts:40-70`: `temperature: 0` derruba
a chamada neste modelo, e `seed` foi testado e não resolveu, com três rodadas
aprovando 8, 5 e 19. A proposta foi descartada por medição própria, antes de
virar código.

O piso de 85 continua bloqueando, embora o `decisoes.md` afirme que o portão
passou a olhar só o risco de alucinação. Fica registrado como divergência: ou o
piso sai, ou o documento é corrigido. Não foi mexido porque afrouxar portão é
decisão do dono, não efeito colateral de um conserto.

**Lição.** É a de 16/09 outra vez, e por isso ela está aqui de novo: quando uma
guarda reprova todo dia, o suspeito não é a guarda, é a instrução que fabrica o
que ela recusa. O detalhe novo é que as duas moravam no MESMO arquivo, a 419
linhas de distância, e nenhuma das duas está errada sozinha.

### A edição inteira sem foto, por duas correções minhas se encontrando

**Sintoma.** A newsletter de 18/09/2026 chegou sem uma única foto de pauta. Só
logotipo, ícones de WhatsApp e do Instagram.

**Causa, em duas camadas, e as duas são minhas, do dia anterior.**

De manhã em 17/09, a bandeira virou último recurso: sem foto da pauta, o
resolvedor devolve uma bandeira americana do Commons, com licença e crédito, e
mantém `status: NO_VALID_IMAGE` de propósito, para o relatório não chamar de
sucesso o dia em que a busca falhou. Ficou registrado na hora que a newsletter
seguiria sem foto nesse caso, porque ela pergunta pelo status. Era caso raro.

À tarde em 17/09, entrou a conferência visual, que abre a imagem e recusa a que
não tem relação reconhecível com o assunto. Ela passou a derrubar a foto
genérica do banco conceitual, que é justamente o material das pautas sem
entidade. O caso raro virou o caso comum.

Reproduzido com o código de produção nas quatro pautas do dia: duas voltaram
`VISUAL_CHECK_FAILED`, com o modelo descrevendo "um conjunto de edifícios altos
em um centro urbano" numa pauta sobre controlador de voo.

**Corrigido.** A newsletter passa a usar a bandeira quando ela é o que existe.
O status continua `NO_VALID_IMAGE` e `noValidImage` continua subindo, então o
relatório segue dizendo em quantos dias a busca de foto da pauta falhou; entrou
um contador separado, `ultimoRecurso`, que é subconjunto e nunca substituto.

**Lição.** Duas correções boas, feitas no mesmo dia, em camadas diferentes, se
encontraram e produziram um defeito que nenhuma das duas tem sozinha. A
primeira criou um estado novo (imagem existe, status recusado) e a segunda
tornou esse estado frequente. Ao criar um estado que antes não existia, procure
quem lê o campo antigo: a newsletter lia `status` e não `asset`, e continuou
lendo certo uma coisa que tinha mudado de significado.


### O pivô mudou o classificador e esqueceu o verificador: quatro dias sem post

**Sintoma.** Em 23, 24, 26 e 28/09/2026 o Instagram saiu sem nenhum post de
notícia, com 41 e 30 pautas aprovadas nos dois primeiros dias. A newsletter saiu
normalmente. O evergreen, que deveria completar o feed, não produziu nada depois
de 22/09.

**Causa.** A publicação deixou de ser sobre imigração em 16/09, e o pivô
reescreveu o eixo e a régua de relevância do CLASSIFICADOR. O VERIFICADOR de
finalistas, que é a segunda leitura e só roda no Instagram, ganhou a lista nova
de eixos e manteve o resto: "o leitor quer se mudar legalmente", relevância como
"o quanto muda a vida de quem planeja a mudança". Ele recusou todas as pautas
daqueles dias com motivos como "notícia de tecnologia sem conexão com a decisão
de imigrar". A newsletter não sentia porque não passa por ele.

O próprio classificador também ficou pela metade: a abertura e a `leitura`
continuavam falando do projeto de mudança, e a editoria `seguranca`, que entrou
no schema em 16/09, nunca entrou em prompt nenhum.

**Por que demorou.** O diagnóstico do social do dia, com as recusas e os
descartes, ia para a resposta HTTP que o cron não guarda e para o log do
contêiner. A única marca no banco era o veredito espalhado em `news_candidates`.

**Corrigido.**

1. `editorial/linha-editorial.ts` é o único lugar da linha editorial, e os dois
   prompts a importam. `linha-editorial.test.ts` falha se um deles voltar a ter
   cópia própria, ou se uma frase da régua de imigração voltar, e prova que a
   conferência acusaria o cabeçalho antigo.
2. A impressão da régua do verificador entrou na chave de reúso da verificação.
   Sem isso, o veredito dado pela régua velha continuaria valendo até o prazo de
   24h vencer. É a lição do guardrail de PI: veredito persistido precisa de
   caminho de invalidação.
3. O diagnóstico do social vai para `platform_events`, tipo
   `social_cycle_diagnostic`, com os motivos das recusas e dos descartes.

**Medido contra a API real**, com as 40 pautas mais recentes que o verificador
tinha recusado: 24 confirmadas, 4 em conflito, 12 recusadas. As recusas que
sobraram são do tipo certo: texto curto demais, fato negativo sobre os EUA,
terceiro país.

**Efeito colateral esperado.** O `promptHash` do classificador mudou, então toda
classificação persistida deixa de ser reaproveitada e o pool é reclassificado
uma vez. A contagem de aprovadas pode mudar nesse dia.

**O que continua aberto.** Por que o evergreen parou em 22/09: o motivo não foi
gravado. A partir de agora ele fica em `payload.diagnostico.evergreen`.

**Lição.** Um pivô de produto é uma mudança de regra, e regra copiada em dois
prompts muda em um. Quando duas leituras existem para se conferir, elas precisam
ler a mesma régua de um lugar só, ou a conferência passa a medir a distância
entre a régua nova e a velha.

### 05/10/2026: cinco frentes certas, e o encaixe publicaria o que ninguém aprovou

**Sintoma.** Nenhum, e foi achado na integração, antes de qualquer capacidade
ser ligada. Cada frente passava nos próprios testes.

**Causa 1, o relógio que não perguntava.** O ramo do portal grava a matéria
`scheduled` com `needs_review` e só a publica aprovada. A produção da véspera
criou um relógio (`publicacao-agendada.ts`) que vira todo `scheduled` vencido
em `published`, sem olhar revisão nem fila. Com as duas capacidades ligadas
juntas, às 06:07 a matéria que ninguém aprovou iria ao ar. Cada frente estava
certa sobre o próprio caminho; ninguém via os dois juntos.

**Causa 2, a peça entregue antes da linha existir.** Os ramos entregavam a
matéria à fila ANTES do upsert em `articles`, e a fila identifica o artigo pelo
id da linha. Toda matéria do dia ficaria fora da fila, e com a fila em
`enforce` nenhuma sairia, em silêncio.

**Causa 3, a imagem fora do hash.** O hash do artigo era título mais HTML. A
refação de imagem troca só a capa, então uma foto podia mudar depois da
aprovação sem o portão perceber.

**Corrigido.** `portao-do-portal.ts` dá aos dois relógios a mesma pergunta da
liberação da fila, com o mesmo hash; o relógio da véspera exige a revisão do
ramo quando os ramos mandam; a entrega das matérias vem depois do upsert; e a
capa entrou no hash, só quando existe, para o hash antigo não mudar. Há teste
de cada caminho produzindo o "não" com o banco de mentira anotando que nenhuma
escrita aconteceu.

**Lição.** É a "mesma regra em três cópias" de 16/09 em escala de frente: quando
duas frentes escrevem no mesmo estado (`scheduled`), cada uma traz a sua regra
de quem sai. A integração não é juntar os arquivos, é procurar todo escritor do
estado que vai ao ar e fazê-los perguntar ao mesmo lugar.

### A capa e, logo abaixo, a mesma foto de novo

**Sintoma.** O dono abriu uma matéria em 05/10/2026 e viu a foto da capa e,
embaixo dela, a mesma foto outra vez.

**Causa.** A edição publicada como artigo traz o HTML do e-mail, que põe a
foto da primeira pauta dentro do corpo, e a página desenha essa foto como capa
por cima. Comparar endereço não pegava: a mesma foto chega como original, como
miniatura do Commons, com `&amp;` ou com `?w=600`.

**Corrigido.** `identidadeDaImagem` compara o ARQUIVO, e
`semImagemDaCapaNoCorpo` tira do corpo a foto igual à capa; o crédito colado
nela vira legenda da capa. O desmonte das edições passou a nunca pôr a capa no
corpo e a levar o crédito marcado.

**Lição.** É a de "A mesma foto em quatro posts" em outro lugar: identidade de
imagem é o arquivo sem os parâmetros de entrega, e comparar URL inteira acha
duas fotos onde há uma.

### A matéria de Chicago reescrita: o que os auditores não pegam (06/10/2026)

**Contexto.** Piloto do molde de matéria completa. Cinco ensaios do redator
sobre a mesma fonte, cada um lido frase a frase contra o texto da Axios.

**Três defeitos que passaram pelos dois auditores, em ensaios diferentes:**

- **Atribuição trocada.** "Chicago tem 39 data centers ativos, segundo a
  Axios", quando a fonte diz "according to the city". Nenhum nome, número ou
  data foi inventado, e o auditor semântico não confere de quem é a fala. A
  voz passou a dizer que a fonte de um número é quem o deu, nunca o veículo.
- **Sequência inventada.** "Johnson respondeu que a cidade continua aberta"
  às críticas do setor: a declaração do prefeito é ANTERIOR e independente.
  Causalidade de ordem não cabe em nenhum dos tipos que o auditor procura com
  segurança. O ensaio foi descartado à mão.
- **Bloco de análise que só recapitula.** O "O que isso significa..." saiu
  repetindo a abertura com 79% das mesmas palavras. Virou regra determinista
  na poda.

**Dois defeitos de coleta, achados porque a matéria foi lida contra a fonte.**
`extrairTextoDeHtml` só lia `<p>`, e o dado central da Axios (os 39 data
centers) está num `<li>`. Com `<li>`, entrou também a barra de compartilhar
("facebook (opens in new window)..."): item de lista que é só link agora sai.
E `&#x27;` (entidade hexadecimal) não era desfeito.

**Lição.** Ancoragem e auditor semântico juntos ainda não garantem fidelidade
de atribuição nem de ordem dos fatos. Até haver conferência para isso, matéria
reescrita por script é lida contra a fonte antes do `--aplicar`, e o
`--de <arquivo>` existe para gravar exatamente a versão lida, já que rodar de
novo daria outro texto.

### A bolha gravada não era a bolha desenhada (06/10/2026)

**Sintoma.** Nenhum visível. Achado ao fazer a bolha desviar de rosto.

**Causa.** `arte.bolha` era `Boolean(secundarioDaCapa)`, o que foi PEDIDO. O
render tira a bolha em silêncio quando a foto do círculo não baixa, e o
recorte nunca desenhou bolha mas recebia a segunda foto do mesmo jeito. Nos
dois casos a linha dizia `bolha: true` numa peça sem círculo, e o ritmo, que lê
esse campo, tirava a vez da peça seguinte sem motivo.

**Corrigido.** `renderizarCapas` devolve `bolha.desenhada`, medida na página
montada, e o congelamento a repassa; o ciclo grava o que foi ao arquivo. O
recorte não recebe mais a segunda foto.

**Lição.** É a "linha gravada mentindo" de 16/09 outra vez: campo que descreve
uma decisão precisa ser escrito por quem a EXECUTA, não por quem a pediu.

### A refação de imagem trocava a foto dos três canais (06/10/2026)

**Sintoma.** Nenhum, achado antes de a fila valer, quando o dono disse que a
refação é por peça e por canal.

**Causa.** `imagemDaPauta` com `ignorarReuso` resolvia a foto nova e REGRAVAVA
`imagem_da_pauta`, de propósito: "para os outros canais reusarem a foto
aprovada". Reprovar a foto do post trocaria, em silêncio, a capa da matéria e
a foto da newsletter da mesma pauta, peças que o editor já tinha olhado e,
talvez, aprovado. O hash da matéria pegaria a troca e seguraria a matéria
aprovada, sem ninguém entender por quê.

**Corrigido.** `ignorarReuso` só resolve: não grava a tabela nem a memória. A
foto nova é gravada na linha da peça reprovada, e só nela. Há teste de que o
canal seguinte continua lendo a foto gravada, e de que reprovar o texto do post
não muda a linha da matéria nem a da newsletter.

**No mesmo trabalho.** A arte do post recongelada pela refação lia o crédito da
foto em `visual.credito`, e o store grava `visual.attribution`: refazer só a
arte apagaria o crédito exigido pela licença. Lê as duas chaves agora.

**Lição.** Recurso compartilhado entre peças com aprovação própria não pode ser
escrito por quem refaz uma delas. "Uma foto por pauta" é uma economia da
produção, não uma regra de publicação.

### Uma classe `font-mono` baixava a Inter inteira em toda matéria (06/10/2026)

**Sintoma.** Medindo a matéria, 99 KB de fonte numa página que só desenha
Sora. A Inter (48 KB) chegava mesmo com o portal inteiro trocado para Sora.

**Causa.** O contador de comentários era `<span class="font-mono">(0)</span>`,
e no tema `--font-mono` aponta para a Inter: um parêntese com um zero puxava o
arquivo inteiro. E a Inter ainda era PRÉ-CARREGADA em toda página, junto com o
segundo arquivo da Sora (`latin-ext`), disputando banda com a capa, que é o LCP.

**Corrigido.** `tabular-nums` no lugar de `font-mono`; Inter sem `preload`;
Sora pré-carregando só `latin` (o `latin-ext` continua declarado e só baixa se
aparecer letra dele na página).

**Lição.** Fonte se audita no navegador (`document.fonts`, as carregadas), não
no CSS: classe utilitária que aponta para outra família não aparece numa busca
pelo nome da fonte.

### O React pré-carregava os dois logotipos, inclusive o escondido (06/10/2026)

**Sintoma.** Dois `<link rel=preload as=image>` de 68 KB cada no topo de toda
página do portal, um deles para um `<img>` com `display: none`.

**Causa.** O React 19 emite pré-carga para `<img>` renderizado no servidor sem
olhar o CSS. O cabeçalho tinha uma versão do logotipo para o celular e outra
para o computador, alternadas por `hidden` e `md:block`.

**Corrigido.** Um `<picture>` com `<source media>`: o navegador escolhe uma
versão, e ela passa pelo otimizador (8 KB em WebP).

**Lição.** Alternar imagem por breakpoint com classe baixa as duas. Para
escolher imagem pela tela, `<picture>`.

### "O Telegram está configurado e não chega nada" (06/10/2026)

**Medido.** O `.env` local tinha `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`
declarados duas vezes. Os dois pares eram idênticos byte a byte, o bot
respondeu ao `getMe`, enxergou o chat privado do dono no `getChat`, e a
mensagem de teste chegou. O defeito não está no repositório: o valor que vale
é o do EasyPanel, que esta sessão não alcança.

**O que impedia responder.** A falha do envio só ia para `console.error`
dentro do contêiner. A rota `/api/admin/alerts/diagnostico` existe, mas pede o
segredo do cron de produção, que é diferente do `.env` local.

**Corrigido.** Toda falha de alerta grava `platform_events` do tipo
`alerta_falhou`, com o motivo (`sem_token`, `sem_chat_id`, `telegram_recusou`,
`erro_de_rede`) e a descrição do Telegram. A próxima pergunta "chegou?" é uma
consulta.

**O suspeito que continua aberto.** A produção das 17:00 e o ciclo das 06:03
alertam de dentro de uma promise solta depois da resposta 202. A própria rota
de diagnóstico tem o modo `?desanexado=1` porque essa forma nunca foi provada.
Se `alerta_falhou` aparecer com `erro_de_rede` só nesses caminhos, a causa é
essa, e o remédio é `after()`.

**Lição.** Variável duplicada no `.env` vale a última, em silêncio. E
"configurado" só quer dizer alguma coisa quando o teste roda no MESMO ambiente
que o cron.

### O resolvedor muta o conjunto que recebe, e toda foto nova parecia repetida (06/10/2026)

**Sintoma.** No primeiro ensaio real do carrossel de notícia, o log mostrava
duas fotos de Trump aprovadas pela conferência visual, e os três slides saíram
sem foto.

**Causa.** `resolveVisualAsset` acrescenta a foto escolhida a
`jaUsadosNestaEdicao` (`usadosAgora.add`). `fotosDoCarrossel` passava o próprio
conjunto e, na volta, conferia se a foto já estava nele: estava, porque o
resolvedor tinha acabado de pôr. Os testes passavam porque o resolvedor de
mentira não mutava nada.

**Corrigido.** O resolvedor recebe uma cópia, e há teste com um resolvedor de
mentira que muta o conjunto como o de verdade.

**Lição.** É a de 16/09 ("fixture que constrói o caso pela chave que o código
usa testa a fixture") em outra forma: o dublê precisa ter os efeitos colaterais
do original, senão o teste prova o caminho que a produção não percorre.

### Duas réguas empurrando o carrossel de notícia em sentidos opostos (06/10/2026)

**Sintoma.** Dos dois primeiros carrosséis reais, um caiu por
`LOW_READER_RELEVANCE` (nenhum "quem" nem "você" no texto) e o outro pelo
auditor semântico, por escrever "para quem pensa em viver em Los Angeles", que o
pacote não sustenta.

**Causa.** A régua de leitor mede relevância procurando palavras de leitor; a
de lastro recusa alcance inventado. Num texto de fato puro, que é o método,
satisfazer a primeira exige violar a segunda.

**Corrigido.** Na notícia a relevância é silêncio permitido
(`conferirLinguagemDoCarrossel`), e o prompt proíbe dizer a quem a notícia
importa sem o pacote nomear o grupo. A régua de lastro não mudou.

**No mesmo ensaio.** `MARCA.avatar` (`public/marca/eua-journal-avatar.png`)
ainda desenha ".usa". O convite de assinatura desenha o remetente em CSS; o
recorte de post continua usando o arquivo e precisa do avatar novo do dono.
RESOLVIDO no mesmo dia: o avatar passou a ser o ícone do site, e o convite
voltou a usar o arquivo.

### O feed repetia a pauta de ontem, e a régua perguntava ao e-mail (06/10/2026)

**Sintoma.** Uma leitura dos últimos 60 posts do Instagram (16/09 a 05/10)
achou 21 deles contando 9 pautas em dias seguidos, três delas em três dias
(o relatório de emprego do BLS, a reunião em Camp David, a amilina da Lilly).
A mesma leitura no feed inteiro achou uma décima, de 15 e 16/09. Manchetes
reescritas a cada dia, então ninguém as reconhecia lado a lado: "Emprego nos
EUA cresce e desemprego fica em 4,2% em setembro" em 03/10, "Emprego em folha
de pagamento aumenta e desemprego fica em 4,2% em setembro" em 04/10.

**O que os pares tinham em comum.** Nos dez, a MESMA candidata: mesma URL,
mesmo `story_id`, cosseno 1.0. A impressão do acontecimento, ao contrário,
mudou de um dia para o outro em seis dos dez, porque a classificação é refeita
e devolve outros atores e termos. Uma régua por impressão não teria pegado.

**Causa.** A régua de repetição existia e rodava, mas sobre o canal errado. O
pool do Instagram é o `approvedEditorialPool`, filtrado pela guarda com
`canal: "newsletter"`, e `verificarRepeticao` compara só dentro do canal. O
ciclo social nunca fazia a pergunta ao canal `instagram`, e se fizesse, a
resposta seria a mesma: no `editorial_history` as únicas oito linhas
`instagram` são do backfill de 05/09, e nenhum caminho de produção jamais
gravou outra. `candidatos-store.ts` documentava `used_social` como "editorial_history
com channel = 'instagram'", um canal que ninguém alimentava. A troca de pauta
da fila (`motivoDeFora` com o canal `instagram`) consultava o mesmo vazio. E a
candidata volta ao pool no dia seguinte porque a coleta lê de novo a mesma
matéria, e nada a marca como usada no feed.

**Corrigido.** `social/historico-do-feed.ts` lê o feed de `social_posts`, com a
candidata de origem junto (URL, entidades, vetor), e o ciclo social tira do
pool, antes do verificador, o que o feed já levou: mesmo `story_id`, e depois
`verificarRepeticao` com o canal `instagram`, nos limiares da repetição
histórica (0.85, e a faixa de 0.72 confirmada por entidade), não o 0.70 do
agrupamento do dia. Os outros caminhos do feed perguntam ao mesmo lugar: a
troca de pauta da fila (`mundo.historico`) e o agendador legado
(`foraDoFeedDaEdicao`). O post agendado passou a gravar a linha `instagram` no
histórico editorial, no store, e `backfill-instagram-no-historico.ts` preenche
o que faltou desde 05/09 (ensaio por padrão).

**Por que `social_posts`, e não o histórico editorial.** É onde o post nasce,
sem um segundo passo que possa falhar calado, e tem duas colunas que o
histórico não tem. `edition_date`: a reexecução do dia veria os posts que ela
mesma agendou de manhã e trocaria a pauta, e o dia ganharia posts. `status`:
o post que o editor cancelou na fila não foi ao feed. As linhas `instagram` do
histórico editorial ficam como registro, e a régua do feed as ignora.

**Feed ilegível tira a notícia do dia**, com o motivo
`INSTAGRAM_HISTORY_UNREADABLE` no diagnóstico. É a regra da persistência
degradada: sem antirrepetição o feed não publica.

**Lição.** É "a régua lia uma chave e o banco gravava outra" com o sinal
trocado: aqui a chave era a mesma, e era o CANAL que ninguém gravava. Quando
uma guarda existe e o defeito acontece assim mesmo, a primeira conferência é
contar as linhas que ela lê. Zero linhas do canal faz `verificarRepeticao`
devolver "histórico vazio, nada a comparar", que é aprovação, e aprovação em
silêncio é indistinguível de régua funcionando.

### A legenda citava o Moraes, e a foto era de um senador (06/10/2026)

**Sintoma.** Nenhum em produção: achado olhando a folha de contato do primeiro
replay dos bancos oficiais. Duas pautas sobre Alexandre de Moraes ganharam a
foto de um senador apontando o dedo numa coletiva, da Agência Senado, e a
pauta do legado de Biden ganhou uma foto noturna da Casa Branca na festa de
Halloween, sem rosto reconhecível.

**Causa.** A régua de identidade da foto de banco era "a legenda cita a
pessoa". A legenda da Agência Senado diz do que a entrevista tratou ("o
senador Fulano fala sobre o ministro Alexandre de Moraes"), e a pontuação ainda
somava 27 pontos de entidade pelo sobrenome solto, o que, com resolução,
proporção, licença e origem, fecha os 70 do piso de pessoa. Citar não é estar
na foto.

**Corrigido.** A pessoa tem que ser a PROTAGONISTA da legenda, a primeira
pessoa que ela nomeia (`protagonistaDaLegenda`), e a foto de banco de pessoa
que não passa sai da fila com `NON_CENTRAL_PUBLIC_FIGURE`, em vez de só ir para
trás. A primeira versão dessa régua NÃO pegou o caso, e a segunda rodada da
folha mostrou a mesma foto: a legenda real começa pelo tema ("investigação
envolvendo o ministro Alexandre de Moraes") e só na frase seguinte diz quem
está na foto ("Senador Jorge Seif durante entrevista"). O nome que vem depois de
"sobre", "envolvendo", "contra" (e "about", "regarding", "against") até o fim
da frase deixou de contar (`semTrechosDeAssunto`), e a legenda real virou teste.
A terceira rodada da folha achou o caso seguinte: com o Moraes fora da frase de
assunto, sobrou uma coletiva de doze senadores ("Participam: ...") e, para o
Fachin, a mesa de uma posse com sete pessoas ("Mesa: ..."). Foto de grupo
deixou de provar identidade (`fotoDeGrupo`): lista na legenda ou três pessoas
nomeadas ou mais. As duas legendas reais viraram teste. A mesma regra pega "Hugo Motta e Lula" (a foto é do Hugo Motta), o
deputado Lula da Fonte e o Jair numa pauta do Flávio. O caso do Biden não é de
legenda: ele é o protagonista, só que pequeno no plano aberto. Esse é o
trabalho da conferência visual, que abre a imagem, e é por isso que ela existe.

**Lição.** Em texto de agência, nome na legenda descreve o assunto da pauta
tanto quanto o da foto. Prova de identidade é a POSIÇÃO do nome e o TAMANHO do
elenco, não a presença. E foram três rodadas da folha de contato, cada uma
achando o caso que a régua anterior deixava passar, em minutos, enquanto os
testes passavam todos: eles tinham sido escritos com a legenda que eu
imaginava, e não com a que o banco escreve. Régua sobre legenda de terceiro se
testa com a legenda dele.

### A conta do modelo ficou sem crédito, e toda foto virou recusa (06/10/2026)

**Medido no replay.** Toda conferência visual e toda pergunta da cena
voltaram `OpenAI API error (429): You have no credits remaining`. Pela regra de
17/09, falha de conferência é recusa: com a conta assim, a produção recusa toda
foto externa e a pauta sem foto não vira conteúdo. Não é defeito do código, e
o efeito é o dia inteiro sem peça. O motivo aparece nas recusas como
`VISUAL_CHECK_UNAVAILABLE`, e é a primeira coisa a olhar quando a queda por
foto subir de repente.

### 06/10/2026: zero post de notícia porque a camada de candidatas falhou, e nenhum erro gravado

**Sintoma.** O ciclo do Instagram das 06:11 conferiu 7 pautas e gravou zero
posts, sem custo de redação de post. Nenhum erro técnico no diagnóstico. A
causa só apareceu por eliminação (PR #98): o bloqueio da composição
`SOCIAL_PERSISTENCE_UNAVAILABLE`, que corta todo post do dia.

**Causa.** O bloqueio acendia com QUALQUER erro em `reuso.erros` da guarda,
leitura ou gravação das candidatas em `news_candidates`. A regra é de 06/09,
quando esta camada era a antirrepetição do feed. Desde a correção da repetição
(acima), a antirrepetição lê `social_posts`, e a gravação deixou de proteger o
dia: falhar ao gravar custa o reuso da classificação AMANHÃ, não a segurança
de hoje. E o texto do erro morria no log do contêiner: o diagnóstico gravava
o bloqueio sem o porquê, e a camada guardava só o `message` do PostgREST, sem
`code`, `details` nem a causa do `fetch failed`.

**O que o banco diz de 06/10, lido sem gravar nada.** O erro em si não ficou
em lugar nenhum: o diagnóstico daquele dia tem `errors: []`, o
`candidatePersistence` da redação só existe na resposta HTTP, e
`newsroom_runs` não tem coluna para ele. O que dá para medir: 209 candidatas
foram gravadas às 09:10 daquele dia (12 aprovadas, 197 recusadas), então a
gravação não falhou inteira. Sobram duas hipóteses, que o banco não separa:
um lote de 100 recusado pelo upsert, ou a LEITURA da janela no começo da
guarda (45 dias, 13 mil linhas, cerca de 40 MB em 27 páginas, que hoje leva
uns 40 segundos e respondeu 200 em todas as páginas). A classificação do dia
custou US$ 1,42, o que é compatível com a leitura ter falhado e o pool ter
sido reclassificado inteiro, mas não prova.

**Corrigido.**

1. A guarda separa `errosDeLeitura` de `errosDeGravacao`. Só a leitura acende
   o bloqueio, porque sem ela o pool é reclassificado do zero e o sorteio de
   24% volta. A gravação que falha segue com os posts.
2. **A guarda que dependia da gravação, e que quase anulou o conserto.** O
   Social Guard só deixa sair notícia com veredito `confirm` (`podePublicar`),
   e lê o veredito da linha de `news_candidates`. Sem a linha, o verificador
   não tem onde gravar e todo post cairia como `SOCIAL_REJECT_UNVERIFIED`:
   tirar o bloqueio trocaria um dia sem post por outro, com a copy paga. Com a
   gravação falhada, as pautas que o verificador confirmou NESTA execução e
   não têm linha recebem a prova em memória (`ciclo-do-dia.ts`), como o
   evergreen já fazia. A regra não muda: recusada ou em conflito continua de
   fora, e há teste dos dois lados.
3. O diagnóstico grava `candidatasNaoGravadas` com o texto do banco, e o
   Telegram recebe UM aviso por dia (`candidatas_nao_gravadas`, pelo mesmo
   registro e envio dos avisos de operação), dizendo o que falhou e que os
   posts seguiram. Em ensaio só o diagnóstico.
4. Os erros da camada levam o texto inteiro (`texto-do-erro.ts`: `message`,
   `code`, `details`, `hint` e a causa), e a leitura que falha também vai para
   `errors` do diagnóstico, junto do bloqueio.

**O que ainda se perde.** O post gravado sem candidata tem `candidate_id`
nulo, e a régua de repetição dos dias seguintes perde, para ele, a URL, o
vetor e as entidades da matéria de origem; continuam o `story_id` (que sai da
URL e pega a mesma matéria voltando) e a impressão do acontecimento.

**Em aberto, para o dono.** Se 06/10 foi a leitura, este conserto não teria
salvado o dia: a leitura que falha continua fechando a notícia. A pergunta é
se o reuso da classificação vale um dia sem post, agora que nada de segurança
depende dele. O próximo caso vai dizer qual das duas foi, com o texto.

DECIDIDO no mesmo dia: a leitura que falha continua fechando a notícia, e
agora avisa no Telegram uma vez por dia (`leitura_de_candidatas_falhou`). Ver
"A leitura das candidatas que falha segura a notícia, e avisa" em
`decisoes.md`.

**Lição.** Quando a guarda que motivou um bloqueio muda de lugar, o bloqueio
precisa ser relido: ele continua acendendo pelo motivo velho. E desligar um
bloqueio pede a mesma pergunta de "a régua lia uma chave": quem mais lê o que
ele protegia. Aqui era o Social Guard, e o teste que roda o ciclo inteiro é o
que mostrou.

### O conserto de capas quebrou uma aprovação pendente (06/10/2026)

**O que.** O `consertar-capas.ts`, rodado pelo Claude em 06/10/2026, gravou
crédito e legenda no HTML da matéria do diesel enquanto ela esperava aprovação
em `aprovacoes`. Com a fila em `dry_run` a matéria já estava `published` e
continuava `aguardando`; o script só se protegia das `scheduled`. O hash da
fila cobre o HTML, deixou de bater, e a aprovação ficou impossível.

**Corrigido.** Antes de gravar, o script confere a peça na fila
(`aprovacao/manutencao.ts`), inclusive no ensaio. Aguardando: grava e reentra
por `enfileirar` com o hash relido da linha, que é a regra da fila para versão
nova (continua aguardando, e a aprovação anterior não cobre a versão nova).
Refazendo, ou aprovada sem liberar: pula com o motivo. Não usa `editarTexto`,
porque crédito de foto não é edição do editor e não deve virar aprendizado.

**Lição.** Script de manutenção que grava conteúdo é mais um escritor da peça,
e todo escritor de peça na fila precisa falar com a fila. "Só published" não
é proxy de "fora da fila" quando a fila está em ensaio.

### O valor colado cabia, segundo o encaixe, e a palavra saía partida (06/10/2026)

**Sintoma.** Achado pela medição no navegador, antes de ir ao ar. Com "US$
1,03 trilhão" colado por espaço sem quebra (a regra do dono da mesma noite), a
capa de texto saiu com "TRILHÃ" numa linha e "O" na seguinte.

**Causa.** A unidade colada é larga demais para a linha no corpo máximo, e o
`overflow-wrap: break-word` do bloco a partia no meio das letras. Partida, ela
não estoura a largura, e o script de encaixe, que encolhe por altura e por
`scrollWidth`, achava que tudo cabia e não descia o tipo.

**Corrigido.** Durante a medida o bloco fica com `overflow-wrap: normal`: a
unidade larga estoura a largura e o tipo desce; o `break-word` volta depois,
só como rede no piso. `validar-valores-na-arte.ts` mede 390 peças e prova que
a régua diz "não" com o espaço comum de volta (108 valores partidos).

**Lição.** Uma proteção de quebra cria uma palavra mais larga, e a rede de
quebra de palavra longa esconde do encaixe que ela não cabe. Ao juntar texto,
medir com a rede desligada.

### 06/10/2026: a newsletter de 07/10 não existiu, e o resto do dia sim

**Sintoma.** A produção das 17:00 de 06/10 gravou `newsroom_runs` como
`failed` às 20:26 UTC: "Edição bloqueada depois de 2 tentativa(s) de correção
(QA 94): REJECT_EDITORIAL_QA: hallucination_risk". O auditor apontou o título
que dizia que o padrão aberto para agentes de IA foi criado "nos EUA" (o pacote
não localizava o padrão) e "estaleiro de submarinos" para uma fábrica de
componentes. Os 5 posts e as 3 matérias de 07/10 estavam na fila; a newsletter,
não. O Telegram disse "Produção da véspera falhou", e nada mais.

**Causa, em três camadas.** (1) O laço de reparo reescreve "somente o
necessário" e repete a frase: duas tentativas não bastaram. (2) O portão sai
por `throw` no FIM da redação, depois de Instagram e portal terem produzido, e a
produção tratava isso como falha da produção inteira: alerta crítico genérico e
nenhum aviso de fila pronta. (3) Não havia como refazer só a newsletter: rodar
a produção de novo criaria posts e matérias em dobro.

**Um detalhe que muda a leitura do bloqueio.** A matéria do "nos EUA" já tinha
sido RETIRADA pela régua de conclusões depois do último reparo, e o risco de
alucinação continuava valendo para a edição: o auditor julga a edição antes da
retirada, e ninguém o pergunta de novo depois.

**Corrigido.** A edição barrada ganha redação nova (até duas, com espera),
tirando a matéria que o auditor aponta quando a edição mantém o mínimo; só a
newsletter barrada vira desfecho parcial com o aviso `newsletter_ausente`; e
`src/scripts/produzir-newsletter.ts` refaz só a edição, com ensaio que trava
toda escrita no banco. O portão não mudou. Ver "A newsletter que falta, e só
ela" em `decisoes.md`.

**Medido no ensaio da mesma noite** (só leitura): a primeira redação foi
barrada de novo (QA 86, risco de alucinação), e a segunda passou (QA 94, sem
risco), com a mesma Anduril abrindo. O sorteio, e não a régua, era o problema.

**O que custou o primeiro ensaio.** Ele classificou de novo as 657 candidatas
que chegaram depois das 17:00, US$ 1,70 na estimativa do código, acima do teto
pedido, e foi interrompido antes da redação. Daí `soReaproveitadas`: refazer a
newsletter de um dia usa o material que a véspera classificou.

**Lição.** Portão que sai por exceção no fim de um ciclo que já produziu outras
coisas precisa dizer o que ficou de pé, e não só o que caiu. E todo canal que
pode ser barrado sozinho precisa de um caminho para ser refeito sozinho.

### A foto do casamento na pauta do Caiado (06/10/2026)

**Sintoma.** O dono reviu a fila de 07/10/2026 e reprovou quatro fotos: a
pauta "Ronaldo Caiado oficializa apoio a Flávio Bolsonaro" (post e matéria)
com um salão de casamento em São Paulo, a da Anthropic com racks de servidor,
a da Anduril com o fundador num palco e nenhuma marca, a do Bret Taylor com um
túnel de dados. Nas palavras dele: "a gente precisa ser 100% certeiro".

**Como o casamento foi escolhido, reproduzido com o código e os dados da
fila.** O post gravou `caminho: "cena"`, `degrau: "cena_ampla"`, Pexels
"elegant-wedding-ceremony-setup-in-sao-paulo", e a conferência aprovou como
"espaço preparado para um evento, contexto genérico". `caminho: "cena"` quer
dizer que NENHUMA entidade foi resolvida, e foi assim:

1. Os atores eram oito nomes. `escolherEntidadeVisual` ordenava por TAMANHO e
   consultava só os quatro mais longos: Tarcísio de Freitas, Flávio
   Bolsonaro, Rogério Marinho, Gracinha Caiado. Ronaldo Caiado, o
   protagonista, nunca foi ao Wikidata.
2. A centralidade empatou Flávio e Gracinha: o "Caiado" do título da fonte
   ("Caiado oficializa apoio a Flávio") casou com o sobrenome DELA. Empate
   vira "ambígua", e ambígua desde 06/10 segue pela cena.
3. A regra "pessoa não troca por cena" só vale quando a entidade resolvida é
   pessoa. Sem entidade, ela nem é perguntada.
4. A pergunta da cena devolveu "event stage Brazil" no degrau amplo, o Pexels
   devolveu salões de casamento, e a conferência com `papel: "cena"` aceita
   "genérico".

Os outros três, pelo mesmo mapa: na Anthropic, "Claude" virou Claude, a cidade
do Texas, empatou com a Anthropic, e a pauta foi para a cena; na Anduril,
"Anduril" é curto e ficou fora dos quatro, e a entidade foi o Palmer Luckey; no
Bret Taylor, a foto dele foi recusada e, como o título DA FONTE ("Meta joins
with group of companies...") não o nomeia, a regra de pessoa não valeu e a
pauta desceu para a cena.

**Corrigido** (ver "O protagonista da manchete" em `decisoes.md`): o
protagonista sai da manchete (a da peça antes da da fonte), é resolvido
primeiro, e com ele não existe cena; a foto da pessoa tem a identidade
conferida contra o retrato de referência, a da organização tem o nome lido na
imagem ou é o logotipo oficial ou o representante conferido. O corte por
tamanho dá a vez a quem o título nomeia; a parte do nome é do primeiro ator
que a tem; recusa 429 do Wikidata deixou de ser "não existe" (no ensaio, o 429
no meio da rajada fez o Caiado "não existir" e a pauta voltar para a cena); e
a conferência da cena recusa salão decorado, casamento, festa e cerimônia.

**Lição.** Quatro regras certas em sequência produziram o erro: corte por
custo, empate por sobrenome, ambiguidade que não mata a pauta, cena que aceita
genérico. Cada uma é razoável sozinha; juntas, trocaram um governador por um
casamento. E falha de rede que vira "lista vazia" é o mesmo colapso de
`if (error || !data)` de 13/09: "não consegui olhar" lido como "não existe".

**Segundo ato, no `--aplicar` (06/10/2026, 23:14 UTC).** As matérias voltaram
certas; os posts, não: Anthropic e Meta ganharam outra foto do Pexels, e o
Caiado ganhou o Capitólio e depois "o resolvedor não achou outra foto". A linha
gravou `visual.protagonista: null` e `caminho: "cena"`. O gancho de imagem do
post lia `news_candidates.classificacao`, coluna que não existe: o PostgREST
devolvia erro, o código lia `data` nulo e mandava `atores: []` ao resolvedor,
e sem atores a manchete não tem protagonista que case. A matéria lia a pauta de
`origemDoArtigo` e não sofria. Corrigido: o gancho lê a pauta que o post guarda
(`contexto_da_refacao`) e, sem ela, as colunas reais (`actors`, `places`,
`event_terms`); e a linha do crédito da legenda passou a ser remontada com a
foto nova, que antes ficava com o fotógrafo da foto velha. O ensaio do script
não pegou isso porque montava a pauta sozinho, pelo mesmo `contexto_da_refacao`,
e não passava pelo gancho: ensaio que não percorre o caminho do `--aplicar` não
prova o `--aplicar`. O `src/scripts/reencapar-arte.ts` tem a mesma leitura da
coluna inexistente e ficou como está.

### A edição de 14/10/2026 e o que o dono apontou nela

Primeira produção depois da troca de servidor, rodada à mão na noite de 13/10.
O dono leu a newsletter e apontou o que está abaixo. Ficam anotados como
aprendizado para corrigir no código, não só nesta edição.

**1. O assunto prometeu uma notícia que não estava na edição.** O assunto e a
manchete ("microsoft vira rival da nvidia") foram escritos com a pauta da
Microsoft dentro. Depois, a pauta caiu por falta de foto (`REJECT_NO_PHOTO`), e
assunto, manchete e preheader não foram refeitos. O leitor abriria o e-mail
procurando uma notícia que não existia. A Microsoft voltou à mão, com foto do
Commons, e o dono gostou do texto. **Corrigir:** retirar pauta depois da
redação obriga a refazer assunto, manchete e preheader, ou a retirar antes.

**2. As notícias de apoio saíram curtas e genéricas.** Gemini 4 Argon e Big Mac
vieram com dois parágrafos que não dizem nada além do título ("descrito como
seu modelo de ponta", "a possibilidade alcança produtos como o Big Mac"). A
do Gemini ainda tinha "nos EUA" sem lastro e fonte fraca (*Central Oregon
Daily*). O contraste com a matéria da Microsoft, escrita com o texto inteiro
da CNBC, deixa claro de onde vem: a pauta curta é a que entrou com o pacote
factual raso. **Corrigir:** pauta com pacote raso não entra na newsletter, ou
entra só como nota rápida.

**3. A foto tem que mostrar o objeto da notícia.** A pauta do Big Mac saiu com
uma foto genérica de dinheiro do Pexels. Se a notícia nomeia o Big Mac, a foto
é a do Big Mac. Mesma família do caso Palmer Luckey e Anduril: a conferência
aceita "contexto genérico" quando a manchete nomeia uma coisa concreta.
**Corrigir:** objeto concreto nomeado na manchete (produto, prédio, pessoa) entra
na busca da foto como o protagonista entra hoje.

**4. Créditos da OpenAI acabaram em silêncio.** Às 22:16 a produção leu 1.117
pautas e recusou todas como `REJECT_UNCLASSIFIED`, com custo zero. O motivo
real (`insufficient_quota`, 429) só aparecia no log do contêiner. O aviso do
Telegram disse "0 pautas com pacote factual", que manda procurar no lugar
errado. **Corrigir:** 429 de cota na classificação vira alerta próprio, com a
palavra "créditos".

**5. Produção rodada fora do servidor sai incompleta.** A produção manual no
Mac usou o `.env` local, sem `EDITORIAL_GUARD` e `SOCIAL_PIPELINE_V2`: os três
artigos foram escritos e não gravados, e os posts saíram pelo caminho legado,
como rascunho. **Regra:** produção fora do servidor só com o ambiente do
servidor carregado (`.env.servidor`, fora do git), nunca com o `.env` antigo.

**7. A falha de cota envenenou as candidatas, e o post descartava o que o
verificador aprovou.** As 1.134 candidatas da rodada sem crédito foram gravadas
com `status = rejected` e `REJECT_UNCLASSIFIED`, sem classificação. A gravação
nunca regravava linha existente, então as rodadas seguintes classificavam e
aprovavam a pauta só em memória; a composição do feed lia o banco
(`podePublicar`) e descartava com `SOCIAL_REJECT_UNVERIFIED` pautas que o
verificador tinha CONFIRMADO (Applied Materials, Walmart, Gemini, e a Microsoft
nem chegou à final). Dois ciclos de posts terminaram com zero. **Corrigido:**
`gravarNovas` completa a linha gravada sem classificação quando a
classificação chega, preservando a verificação; a linha já classificada
continua intocada.

**8. O artigo da produção manual saiu no formato da newsletter.** Com o `.env`
antigo, os ramos ficaram desligados e a esteira caiu no caminho velho, que
publica a edição inteira como um artigo só (`edicao-AAAA-MM-DD`). O dono
cancelou: a ideia é uma matéria desenvolvida por notícia, que é o que o ramo do
portal faz no servidor.

**6. Endereço do Pexels com `&` codificado duas vezes** no HTML da newsletter
(`&amp;amp%3B`). A imagem abre porque o Pexels ignora o parâmetro torto, mas o
recorte pedido na URL se perde.

## Legal & marca

### Não usar o mascote do Claude como identidade genérica da conta

Usar o personagem oficial da Anthropic/Claude como mascote de todo post
(incluindo assuntos sem relação, tipo AWS ou ChatGPT) passa a impressão de
afiliação/endosso que não existe, além de risco de denúncia de propriedade
intelectual. Decisão: o mascote do Claude só aparece em posts
especificamente sobre Claude Code, como referência editorial pontual —
identidade geral da conta usa um personagem próprio e original (ver
`opendesign-renderer.ts`, `HOODIE_MASCOT_DESCRIPTION` vs
`CLAUDE_MASCOT_DESCRIPTION`).

## Ambiente de desenvolvimento

### Sessão do Claude Code tem rede restrita a domínios, não IPs

Chamar `http://<IP-da-VPS>:<porta>/...` diretamente (ex: webhook de deploy
do Easypanel) trava em timeout — o proxy de saída da sessão só libera
HTTPS pra domínios conhecidos. O mesmo domínio via HTTPS
(`https://casaloti.ia.br/...`) funciona normalmente. Na prática: quando
precisar disparar algo por IP:porta, pedir pro usuário rodar o comando, ou
usar a URL HTTPS do domínio se existir uma.

---

## Schema, dados e ambiente

Entradas de 2026-09-03 e 04.

### Seis dias sem produzir, e ninguém soube

**O que.** Em 2026-09-03 a produção foi encontrada parada desde 28/08:
`newsroom_runs`, `news_editions`, `articles` e `social_posts` todos com último
registro em 28/08. Seis edições não produzidas, seis dias sem newsletter e sem
post.

**Causa.** O cron não existia em lugar nenhum. Conferidos os quatro lugares
possíveis: `/etc/crontab` (só entradas padrão do Debian), `/etc/cron.d/` (só
docker-prune, e2scrub, monarx, sysstat), crontab do `deploy` (vazio) e a base
do EasyPanel (zero ocorrências de "schedule" ou "cron"). O cron da Hostinger
foi desligado na migração para a VPS — como o próprio `migracao-vps.md` manda
— e o da VPS nunca foi criado.

**Por que ninguém foi avisado.** O Tier 0 — alertas de Telegram, watchdog,
auto-refresh do token da Meta — estava no repositório e **não em produção**.
Os dois merges de 29/08 nunca foram deployados. A rede de proteção construída
justamente para gritar nesse cenário não estava no ar.

**Como foi diagnosticado sem privilégio no servidor.** `newsroom_runs` vazio no
período prova que a chamada não chegou à aplicação — uma execução que quebrasse
gravaria `failed`. E o commit publicado foi cercado testando quais rotas
respondem 401 (existe) contra 404 (não existe):
`/api/admin/carousel-design` e `/api/cron/refresh-instagram-token` davam 404,
`/api/cron/tutorial` dava 401. Confirmado depois no disco, em
`/etc/easypanel/projects/core/web/code`, que é legível sem sudo.

**Corrigido.** Crontab instalado no usuário `deploy` e deploy do `web` disparado
pelo webhook do EasyPanel.

**O que fazer.** Migração de host move o agendamento junto — e a verificação de
que o cron novo disparou tem que ser um item explícito, não uma suposição.
Um site respondendo 200 não diz nada sobre o pipeline: durante os seis dias o
site esteve no ar o tempo todo. O sinal é `newsroom_runs`, e agora o watchdog.

### Três dias sem newsletter: a decisão certa, comunicada por exceção

**Sintoma.** Último disparo em 05/09/2026. Em 06, 07 e 08 nada saiu, e
`newsroom_runs`, `news_editions` e `editorial_history` estavam vazios nos três
dias. A leitura imediata, e a que o incidente de agosto ensinou, era cron morto.

**Não era.** O log do próprio cron, em `/home/deploy/newsroom-cron.log`, tem as
três chamadas, às 09:03:01, 09:03:02 e 09:03:02 UTC, cada uma com resposta
`{"ok":true,"accepted":true}`: cron disparou, autenticação passou, a aplicação
aceitou. E as classificações persistidas em `news_candidates` provam que a
redação rodou inteira: em 07/09 às 09h foram gravadas 35 classificações, e em
08/09 às 09h outras 152, com os motivos nominais de recusa.

**Causa.** A linha editorial aprovou menos que o mínimo de 2 pautas. Reproduzido
em produção pelo `admin/newsroom/run` em dry-run: HTTP 500 em 40 segundos com
`"Edição não fecha hoje: 1 pauta(s) aprovada(s), mínimo 2. 191 pautas recusadas
pela linha editorial."` Isso é a regra funcionando. Dia sem pauta não vira
newsletter, e completar com o que o filtro recusou é não ter filtro.

**O defeito real.** A decisão era comunicada com `throw`. Um throw naquele ponto
acontece antes de qualquer escrita: `news_editions` e `newsroom_runs` ficam
adiante no fluxo e nunca eram alcançados. Três dias de acerto editorial não
deixaram uma linha em lugar nenhum e ficaram **indistinguíveis de um cron
morto**. Pior: o `.catch` da rota classificava o acerto como "Redação falhou",
em nível crítico, e pingava o watchdog como falha.

**Corrigido.** Dia sem pauta passou a ser resultado, não exceção:
`registrarDiaSemEdicao` grava um run com status `cancelled` (valor que já
existia no CHECK, sem migration), com as contagens e o motivo
`EDITORIAL_MINIMUM_NOT_MET`, e `runNewsroom` devolve `ok: false` com motivo
próprio. O alerta virou aviso com o número que importa, e o watchdog recebe
sucesso, porque a pergunta dele é se a chamada chegou à aplicação, e chegou.

**Detalhe que quase virou um segundo bug.** `newsroom_runs.idempotency_key` é
UNIQUE global. Gravando o dia sem edição com a chave canônica do dia, uma
recuperação bem-sucedida mais tarde perderia o próprio registro de sucesso e o
dia ficaria arquivado como cancelado tendo publicado. Daí o sufixo
`#sem-edicao`: registro que mente é pior que registro ausente, que é justamente
o problema que esta correção veio resolver.

**Consequência no Instagram.** O fluxo antigo cria `social_posts` a partir da
edição. Sem edição, não houve post: é consequência, não problema separado.

**Lição, que é a de agosto com o sinal trocado.** Em agosto, tabela vazia
significou cron morto. Em setembro, significou linha editorial funcionando. Os
dois exigem reações opostas e nenhum dos dois deixava rastro. Ausência de linha
nunca é diagnóstico: só é quando o caminho de sucesso E o de recusa ambos
escrevem. E o corolário: portão que decide não publicar precisa gravar antes de
sinalizar, porque sinalizar por exceção apaga o rastro do que ele decidiu.

### Google News era fonte, não descoberta, e o assinante clicava nele

**Sintoma.** Quatro matérias das edições de 04 e 05 de setembro de 2026 saíram
com `news.google.com/rss/articles/CBMi...` como link da fonte. Quem clica cai
num interstitial do Google; seguindo o link de fora, a resposta é
`google.com/sorry` com HTTP 429.

**Causa.** Nenhum filtro estava errado. O deduplicador escolhia o primário por
PRIORIDADE (`candidate.priority === 1 && primary.priority > 1`), e o `url` do
primário é o que vai publicado como fonte. Com o item do Google News e o do
feed direto empatados em prioridade 1, o agregador ficava. O enriquecimento
depois buscava o texto por uma URL secundária e dava certo, então a pauta
passava em tudo com um link que não leva a lugar nenhum.

E existia uma função escrita para exatamente esse caso, `escolherUrlPublicavel`
em `regras-duras.ts`, com teste próprio, **que ninguém chamava fora do próprio
teste**. O comentário dela nomeia o incidente que a motivou.

**Corrigido.** Agregador nunca é a identidade do grupo, e essa regra vem antes
da prioridade; `escolherUrlPublicavel` entrou na guarda, e sem endereço próprio
comprovado a pauta não publica.

**A medida que explica o resto.** Das 987 candidatas classificadas entre 01 e
08 de setembro, **675 vieram do Google News, e nenhuma foi aprovada** — 68% da
coleta. Dessas, 177 foram marcadas como imigração pelo classificador: material
da vertical, identificado, e inutilizável porque o link não resolve. Não existe
atalho técnico: o `<link>` do item é um blob base64 resolvido por JavaScript via
POST assinado, e seguir isso seria engenharia reversa de endpoint privado.

**O que o feed entrega e o código jogava fora.** Todo item do Google News traz
`<source url="https://ogletree.com">ogletree.com</source>`, com o publisher
real, em 100 de 100 itens medidos. `parseRSSItems` extrai título, link, data,
descrição, autor e imagem, e ignora esse campo. É o único sinal de procedência
disponível, e é o que transforma o agregador em ferramenta de descoberta: os
publishers que ele intermedia são a lista de quem assinar direto.

**Lição.** Agregador é para descobrir quem assinar, nunca para ser a fonte. E
função de guarda escrita e não chamada é pior que função ausente: ela dá a
impressão de que o caso está coberto. Se existe teste e não existe call site, o
teste está provando uma coisa que não acontece em produção.

### BACKLOG: GOOGLE_NEWS_DISCOVERY_ONLY

**O que falta.** Em 08/09/2026 as 11 consultas do Google News cuja cobertura
direta já existia foram desativadas, e cinco feeds diretos entraram no lugar
(Wolfsdorf, National Law Review, JD Supra, Ogletree, RN Law Group). Quatro
consultas continuam ativas porque nenhum feed direto cobre o ângulo: asilo e
refúgio, câmbio e custo de vida, e brasileiros nos EUA.

**O objetivo, para quando for feito.** Google News só como descoberta. Nunca
como URL final. Ao encontrar um item, extrair o publisher do campo
`<source url>`, que existe em 100% dos itens e hoje é descartado por
`parseRSSItems`; tentar resolver a matéria na origem direta; e sem origem
direta comprovada, não publicar.

**O que já está no ar dessa ideia.** A metade defensiva: agregador nunca é a
identidade do grupo na deduplicação, e `escolherUrlPublicavel` recusa a pauta
que ficou só com link de agregador. Falta a metade ativa, que é usar o
`<source url>` para casar com a fonte direta.

**O que não vale tentar.** Resolver o link do agregador. Medido: o `<link>` do
item é um blob base64 resolvido por JavaScript via POST assinado, e seguir a URL
de fora devolve `google.com/sorry` com HTTP 429. Seria engenharia reversa de
endpoint privado, e 79% da coleta passaria a depender dela.

### Token de longa duração da Meta expira em ~60 dias

**O que.** `INSTAGRAM_ACCESS_TOKEN` é um token longo que vence. Antes do Tier 0
ele era fixo no env: quando vencia, a publicação parava sem aviso.

**Corrigido em** `a0981ae` — cron diário `/api/cron/refresh-instagram-token`
renova quando falta pouco e alerta no Telegram se não conseguir.

**O que fazer.** Se a publicação parar, conferir `newsroom_runs` e o alerta do
Telegram antes de suspeitar do código.

---

### Data em UTC gravava o dia seguinte

**O que.** O pipeline usava `new Date().toISOString()` para a data da edição.
Toda execução depois das 21h no Brasil era gravada com a data do dia seguinte.

**Corrigido na** migração multi-projeto, com `projectToday(project)`, que
devolve a data no fuso de `projects.timezone`.

**O que fazer.** Nenhuma data de conteúdo vem de `new Date()` nem de
`current_date` (que é UTC no servidor). Sempre `projectToday(project)`. Esta
armadilha voltou a aparecer em 2026-09-03, ao desenhar
`prompt_concept_results.snapshot_date` — o `default current_date` foi removido
justamente por isso.

### `DEFAULT` de `project_id` é dívida, não conveniência

**O que.** As tabelas antigas ganharam `project_id` com `DEFAULT` do projeto
semente para não quebrar o código que ainda não passava o projeto.

**Risco.** Enquanto o `DEFAULT` existe, um call site esquecido grava
silenciosamente no projeto errado — e não há erro para investigar depois.

**O que fazer.** Tabela nova nasce com `project_id not null` **sem** default.
As tabelas `prompt_*` seguem essa regra.

### O banco tem estrutura que o repositório não descreve

**O que.** Em 2026-09-03, ao começar a Fase 0 do Sistema PROMPT, as oito
tabelas `prompt_*` **já estavam em produção** — aplicadas direto no banco, fora
de `supabase/migrations/`, sem nenhum arquivo do repo descrevendo-as. O desenho
aplicado era mais rico que o do documento de arquitetura (sequência de Direct,
régua de e-mail, explore/exploit, tabela `prompt_learnings`) e usava outro
vocabulário nos CHECKs: `status` é `draft`/`ready`/`published`/`blocked`/
`archived`, não os sete que o documento sugeria.

**Consequência.** Uma Fase 0 inteira foi escrita contra o schema do documento e
quebrou contra o banco real (`column prompt_campaigns.error_message does not
exist`), exigindo reescrita.

**O que fazer.** Antes de escrever código contra qualquer tabela, ler o schema
do **banco**, não o documento nem as migrações. Sem acesso SQL, o schema exposto
pelo PostgREST dá colunas, tipos, obrigatoriedade e chaves estrangeiras:

```bash
curl -s "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" | jq '.definitions'
```

CHECKs, unicidades e índices só saem por SQL — `pg_get_constraintdef` mais
`pg_indexes`, no SQL Editor. E migração que contradiga produção **não** entra em
`supabase/migrations/`: num banco novo criaria estrutura errada.

### UNIQUE sobre coluna nullable não protege nada

**O que.** Em 2026-09-03 criei `prompt_concept_results.snapshot_date` como
nullable e pus `unique (campaign_id, snapshot_date)` em cima dela, para
garantir um retrato por campanha por dia. No Postgres, nulos são **distintos
entre si** numa constraint UNIQUE: N linhas com `snapshot_date` nulo para a
mesma campanha passavam sem violação.

**Por que passou despercebido.** O teste na réplica preenchia `snapshot_date`
explicitamente, então a duplicata era barrada e a garantia parecia funcionar. O
caminho não testado — quem grava esquecer a coluna — era justamente o que a
constraint deveria cobrir.

**Corrigido em** `20260903130000_prompt_snapshot_date_not_null.sql`.

**O que fazer.** Unicidade que inclui coluna nullable precisa da coluna
`not null`, ou de um índice único parcial (`where col is not null`) mais uma
regra explícita para o caso nulo. E teste de invariante precisa exercitar o
caminho em que quem chama **erra** — o caminho correto não prova constraint
nenhuma.

### Constraint acrescentada com a tabela vazia não pode falhar

**O que.** Os invariantes de `prompt_*` (dedupe do funil, unicidade de lead,
formato da keyword) foram aplicados em 2026-09-03, enquanto as oito tabelas
ainda tinham zero linhas.

**Por que importa.** Depois, com dados, um único par duplicado impede a criação
da constraint, e o conserto passa a exigir limpeza manual — decidir qual linha
duplicada morre, em produção, com o funil rodando.

**O que fazer.** Unicidade e CHECK entram na janela em que a tabela está vazia.
Adiar é trocar um `ALTER TABLE` de segundos por uma migração de dados.

---

### `zod` era dependência não declarada

**O que.** `zod` é importado por código de runtime (`newsroom/schemas.ts`,
`social/instagram/schemas.ts`, `carousel-templates/tokens.ts`), mas chegava só
transitivamente por `eslint-config-next` — uma devDependency.

**Por que não quebrou.** Os dois Dockerfiles rodam `npm ci` puro, que instala
devDependencies. Confirmado com `npm ci --omit=dev` numa cópia limpa: o pacote
não vinha.

**Corrigido em** `7e940d2`, fixado em `4.4.3` exata — a versão que já estava
resolvida, para declarar a dependência sem subir a biblioteca que valida toda
saída de LLM do sistema.

**O que fazer.** Antes de enxugar imagem com `--omit=dev`, testar
`npm ci --omit=dev` numa cópia e conferir que os imports de runtime resolvem.

### Chave SSH com passphrase falha como "chave não autorizada"

**O que.** A chave `~/.ssh/claude_code` do VPS tem passphrase. Conexão
não-interativa falha com `Permission denied (publickey,password)` — mensagem
idêntica à de chave não instalada no servidor.

**Diagnóstico.** `ssh-copy-id` respondeu `All keys were skipped because they
already exist`: a chave estava lá, o `ssh` é que não conseguia destravá-la.

**O que fazer.** Carregar no agent uma vez
(`ssh-add --apple-use-keychain ~/.ssh/claude_code`) antes de concluir que o
acesso não existe. E lembrar que o usuário `deploy` não está no grupo `docker`:
dá shell, não alcança containers nem o EasyPanel.

### `.env` salvo como Rich Text

**O que.** Um `.env` criado pelo TextEdit foi salvo como `.env.rtf`. Nesse
formato nenhum carregador o lê, e renomear não resolve — o conteúdo é RTF.

**O que fazer.** `textutil -convert txt .env.rtf -output .env`, depois
`chmod 600`, e conferir que não sobrou caractere não-ASCII: as aspas curvas do
autocorretor corrompem valores de chave silenciosamente.

```bash
LC_ALL=C grep -c '[^ -~]' .env    # tem que ser 0
```

### 15/10/2026: cinco posts escolhidos, zero gravados, por causa do id da foto

**Sintoma.** A produção de 15/10 escolheu 5 posts, todos com foto, e gravou
nenhum. O aviso disse "0 posts" e nada mais. O motivo estava só em
`social_cycle_diagnostic.diagnostico.errors`: `insert or update on table
"social_posts" violates foreign key constraint
"social_posts_visual_asset_id_fkey"`.

**Causa.** `visual_asset_id` é chave estrangeira para `visual_assets`. A foto
do acervo próprio (primeiro lote em 14/10) chega com o id da tabela do ACERVO,
e quatro das cinco fotos do dia eram do acervo. O insert é um lote só, então
uma linha recusada derrubou as cinco. `editorial_history.visual_asset_id` tem a
mesma chave e o mesmo risco na newsletter.

**Corrigido.** `idNaBiblioteca` (`visual/biblioteca.ts`) só devolve id de
asset que mora em `visual_assets`: nunca o do acervo, e só uuid. O post e o
histórico da newsletter usam a função. A foto continua inteira em
`content_json.visual`, que é onde a antirrepetição lê.

**Lição.** Fonte nova de asset é mais um escritor de toda coluna que guarda o
id do asset. Chave estrangeira com nome genérico (`visual_asset_id`) parece
aceitar qualquer asset, e só aceita os de uma tabela.

### 05/11/2026: a capa do Flávio mostrava só a testa, e a regra de 06/10 era a causa

**Sintoma.** A manchete da home, no computador, mostrava o alto da cabeça do
Flávio Bolsonaro e mais nada. O card do Trump mostrava do cabelo ao olho. O dono
leu como "o problema de enquadramento voltou".

**Causa.** Não voltou: era a correção de 06/10 funcionando como escrita. Para o
retrato oficial do Caiado, com a cabeça colada na borda, a regra passou a cortar
tudo pelo pé (`object-top`). Foto com o rosto no meio (a do Flávio é 2:3, numa
caixa 16:9 que mostra 37% da altura) perde o rosto inteiro com essa regra.

**Corrigido.** O corte sai a 25% da altura, escolhido numa folha com cinco fotos
reais, quatro posições e duas caixas (`producao-manual/_teste-recorte.mjs`). A
manchete da home mostra a foto inteira sobre ela mesma desfocada, como a capa da
matéria faz desde 14/10: retrato fechado em 16:9 não tem posição de corte boa.

**Lição.** Regra de recorte escolhida olhando UMA foto conserta aquela foto. A
conferência é uma folha com fotos de enquadramentos diferentes, e o
`producao-manual/_fotos-portal.mjs` fotografa a home servida para ver o resultado.

### 05/11/2026: botão nenhum do site tinha negrito, pela mesma regra solta de 16/09

**Sintoma.** Redesenhando a fila de aprovação, os filtros e as abas saíam sem
negrito e no tamanho do pai, com `font-semibold` e `text-[14px]` na classe.

**Causa.** `globals.css` tinha `button, input, textarea, select { font: inherit }`
FORA de layer, depois do import do Tailwind. É o caso do `a { color: inherit }`
de 16/09 com outra propriedade: estilo sem layer vence utilidade em layer, e
nenhuma classe de fonte funcionava em botão nenhum do site. O "Assinar" do
portal tinha `font-bold text-sm` e saía em 400 e 16px.

**Corrigido.** `button` entrou em `@layer base`. Os campos ficaram de fora de
propósito: o de e-mail do portal tem `text-sm`, e com a regra em camada cairia
para 14px, o que faz o Safari do iPhone dar zoom ao tocar.

**Lição.** A entrada de 16/09 consertou a regra que causou o sintoma e não
procurou as irmãs. Ao achar uma regra solta que vence utilidade, ler o arquivo
inteiro atrás das outras. Medir no navegador (`getComputedStyle`) achou em um
minuto.

### 09/11/2026: carrossel aprovado e liberado, recusado pelo publicador

**Sintoma.** O carrossel do caso Jensen Huang foi aprovado às 17:17, liberado,
e não saiu. Às 17:31 o worker o marcou `failed` com
`SOCIAL_V2_PAYLOAD_INCOMPLETE: content_json.visual`.

**Causa.** O script do chat que gravava o carrossel manual não escrevia
`content_json.visual`, e o worker exige o registro da foto da capa para
conferir a variante. O hash da fila não cobre esse campo, então a aprovação
continuou valendo depois do conserto, e bastou devolver a linha a `scheduled`.

**Corrigido.** `_agendar-carrossel-manual.ts` exige `--foto-capa` e grava o
campo. **Lição:** caminho manual que grava `social_posts` precisa do contrato
inteiro do worker (`carga-v2.ts`), e o ensaio só prova o que ele confere.

### 09/11/2026: o Direct do comentário NEWS mandava um link morto

O funil de comentário (OpenReply, automação da palavra NEWS) mandava
`https://casaloti.ia.br/newsletter?...`, e o domínio já respondia 503 depois da
mudança para `euajournal.com`. A mensagem mora no OpenReply, não no código
(ver `decisoes.md`), e o texto ainda falava de "regras de visto". A troca é no
painel do OpenReply. O padrão de `ENDERECO_DO_SITE` em `marca.ts` ainda é
`casaloti.ia.br`, e só não pesa porque a produção define `NEXT_PUBLIC_SITE_URL`.

### O maior retângulo sem marca era uma coluna escura vazia (09/11/2026)

**Sintoma.** Achado antes de ir ao ar, no primeiro Reel de canal montado com
vídeo real (Powell em Harvard, CNBC Television). O corte do molde B, medido
pela máscara de sobreposição, saiu na coluna escura à esquerda do palco, e o
Reel mostrava um canto preto com uma luz, sem ninguém falando.

**Causa.** `maiorRetanguloLivre` escolhe o MAIOR retângulo na proporção que não
toca a máscara. A régua é de área, não de conteúdo: o palco com logotipo,
"LIVE" e legenda gravada embaixo deixava livre mais área do lado escuro e
parado que do lado de quem fala. E a legenda gravada que muda a cada frase não
é "parada", então a máscara nem a via.

**Corrigido.** O vídeo deitado de canal tem corte próprio,
`corteDoCanalNaGrade`: sempre dentro da faixa limpa da transmissão (14% a 74%
da altura), fora da máscara, e centrado no centro de massa da ATIVIDADE (o
desvio entre os quadros), que é quem fala. O teste usa a mesma cena: coluna
parada de um lado, atividade do outro.

**Lição.** Corte "sem marca" não é corte bom: tirar o que não pode aparecer é
metade da régua, a outra é mostrar o que tem de aparecer. E a folha de quadros
com o corte desenhado mostrou em um olhar o que nenhum número mostrava.

### 10/11/2026: o plano fechado empurrou o fim de semana para segunda, e a descoberta de Reels não rodava

**Sintoma 1.** Na sexta 06/11 a Bruna pediu posts para sábado e domingo. Os
planos de 07 e 08 estavam `aprovado/pronto`, o diretor só respondia "pronto",
e o Claude dela planejou 09/11 sem dizer que isso não atendia o pedido. Os dias
07 e 08 ficaram com 3 e 1 peça viva no Instagram.

**Causa.** O plano era um tiro só: nenhuma etapa voltava de `pronto`, e não
existia ferramenta para pôr pauta num dia aprovado. Corrigido com o
complemento e o link (ver `decisoes.md`). A instrução do MCP passou a dizer que
a data pedida não se troca por outra.

**Sintoma 2.** O plano dizia "vídeo primeiro", e nenhum dia teve Reel de
vídeo. `reels_candidatos` não tinha linha desde 09/11 e a última
`reels_rodada` em `platform_events` era de 30/10.

**Causa.** A rota `/api/cron/reels` existe em produção (responde 401 sem o
segredo), mas nada a chama: a linha de cron de hora em hora nunca entrou no
agendador atual. Sem descoberta não há vídeo sugerido, e a regra "vídeo
primeiro" do plano não dispara, porque ela só pede Reel de vídeo quando há
sugerido. **Lição:** capacidade nova que depende de cron só está ligada quando
há `reels_rodada` no banco, não quando o código está no ar.

**Corrigido sem cron**, por escolha do dono: o `fazer_o_dia` roda a busca de
vídeos junto com a coleta de notícias. Ver `decisoes.md`.


### 10/11/2026: o plano propôs vídeo de 28/10, e a Bruna reprovou o dia inteiro

**Sintoma.** O plano de 10/11 levou dois Reels de vídeo do Flávio Bolsonaro
chegando aos EUA, publicados em 28/10 e já transformados em Reel no perfil. O
próprio Claude escreveu no `porque`: "só entra porque a plataforma exige 2
Reels de vídeo".

**Causa, em três partes.** (1) `reels_candidatos.sugeridos` não tinha janela de
data: a descoberta deixa a linha `nova` para sempre, e dos 70 vídeos `nova`, 50
eram de antes de 09/11, com a nota empatada com os de hoje. (2) A regra "vídeo
primeiro" de 09/11 obrigava 2 Reels de vídeo sempre que havia sugestão, então
o plano completava com o que tinha. (3) O plano só conhecia os `storyId` dos
planos aprovados: a mesma história chegando por outro perfil ou outro veículo
não era reconhecida como repetida.

**Corrigido.** Vídeo sugerido só das últimas 36 horas, e sem data fica de
fora (`inicioDosSugeridos`). Pauta do plano e do complemento também em 36
horas, pela data da fonte (era 48). O plano e o complemento recebem as
manchetes dos últimos 7 dias do feed (`manchetesDoPerfil`) com a proibição de
repetir o fato, e veem a data de cada vídeo. O mínimo de vídeo continua, mas o
plano pode levar menos quando diz em `porque.reels` por que nenhum serve.

**Lição.** A regra "só fato de hoje ou de ontem" estava na triagem de notícias
e não na fonte nova (vídeo), que chegou depois. Fonte nova de pauta precisa da
mesma janela de data. E regra que OBRIGA uma cota sem saída faz o modelo
completar a cota com o que tiver, mesmo sabendo que está errado.

### 10/11/2026: o Reel cortou a cabeça do Trump, e dois posts prontos não entraram na fila

**Sintoma 1.** O Reel do Trump defendendo Hegseth, de um vídeo da ABC no X,
saiu com a testa cortada no alto do quadro.

**Causa.** O vídeo já chegava em pé (480x852), bem enquadrado, com o logotipo
"abc NEWS" no canto de cima. Para cumprir "marca de terceiro não aparece", o
Claude escolheu um corte que começava em y 130, abaixo do logotipo, e a cabeça
foi junto. Nenhuma régua conferia o que o corte tirava, só o que ele evitava.

**Corrigido.** Vídeo em pé no molde B entra inteiro: o corte proposto e o do
Claude são ignorados (`videoEmPe`, na conferência e no render), e o logotipo é
apagado no próprio quadro com o `delogo` do ffmpeg (`caixasParaApagar`). Só
sai a caixa que mora num canto: no vídeo da ABC a máscara também achou o
painel da Casa Branca e a borda do púlpito, e apagar aquilo borraria o vídeo.
A faixa de manchete da ABC dos primeiros segundos continua, porque não é
parada o vídeo inteiro e a máscara não a vê.

**Sintoma 2.** Anthropic e Ring viraram matéria do portal e não viraram post.

**Causa.** Os dois ficaram prontos às 15:27 de Brasília, quando o dia só tinha
mais dois horários, e os dois foram para Rubio e Massie. O Reel de vídeo já
procurava o dia seguinte desde 29/10; o post do MCP, não, e o aviso "sem vaga"
ficava só na resposta ao Claude.

**Corrigido.** `proximaVagaDoInstagram` (`social/proxima-vaga.ts`) é a regra
dos dois: o dia pedido e, sem vaga, até três dias à frente. O diretor conta o
post que foi para outro dia como agendado.

**Lição.** Regra que proíbe uma coisa (a marca) precisa dizer o que não pode
ser sacrificado por ela (a cabeça). E a mesma regra de vaga em dois caminhos é
a "mesma regra em três cópias" outra vez: quando uma ganhou a saída para o dia
seguinte, a outra ficou sem.

### 10/11/2026: posts saindo com minutos de diferença

**Sintoma.** Em 09/11 um post aprovado às 23:04 (planejado para 22:00) saiu
onze minutos antes do seguinte; em 10/11 dois Reels aprovados para as 18:07
saíram com um segundo de diferença.

**Causa.** A escolha da vaga respeitava 45 minutos entre posts, mas a
liberação da fila não: ela punha o post no horário planejado, ou AGORA se ele
já tinha passado, sem olhar o que já estava agendado. A liberação é a porta de
todo post (plano, complemento, Reel, peça feita à mão), e era a única sem a
régua.

**Corrigido.** `horarioSemColar` (`social/espacamento.ts`), chamado na
liberação do post: o horário é empurrado para depois enquanto estiver a menos
de 45 minutos de outro post agendado ou publicado. Rascunho não conta. A mesma
constante vale para `vagasDaTarde`.

**Lição.** Regra de espaçamento na escolha da vaga não alcança quem muda o
horário depois. Toda escrita de `scheduled_at` precisa da mesma régua.

### 02/12/2026: as travas do MCP da Bruna, cinco causas e nenhuma no log

A Bruna documentou quatro travas no motor Claude: a troca de foto com "erro de
armazenamento", a newsletter que não saía, o post avulso que não andava com
outra tarefa aberta, e o complemento parado atrás da newsletter. No dia 02/12 o
"faça o dia" esgotou o tempo duas vezes e a triagem "trocou de lote sozinha".

**1. A newsletter nunca passou da redação, desde 25/11.** O laço da newsletter
acha a resposta do Claude pelo hash do prompt. `pautaDaCandidata` gravava
`publicadoEm: ""`, a pauta avaliada completava com `new Date()`, e o prompt
mudava a cada execução: a redação entregue nunca era achada, o laço pedia outra
com chave nova, e o QA não rodou NENHUMA vez (zero tarefas `auditar_newsletter`
em sete dias). Por isso "voltou para refazer sem dizer o motivo": não havia
motivo. Medido no banco: três redações de 01/12 com o mesmo tamanho de prompt e
só o `published_at` diferente. Corrigido na origem (a data gravada da
candidata) e na chave (`chaveDe` ignora carimbo de hora). Teto de 3 redações, e
no teto nenhuma tarefa da newsletter fica aberta.

**2. A tarefa mais antiga mandava no dia.** O diretor devolvia a primeira
tarefa aberta, e a newsletter presa ficava na frente do post do link e do
complemento. Agora o post vem primeiro, depois triagem, plano e complemento,
depois a matéria, e a newsletter por último. A pauta do link, e a da tarefa
recém-entregue, andam antes de tudo (`prioridade`).

**3. A triagem de 29/11 voltou em 02/12.** `proxima_tarefa` devolvia a tarefa
aberta mais antiga de QUALQUER dia, e a triagem abandonada em 27/11 era a mais
antiga. O `proximo` da entrega dela continuou o dia 29/11: daí o "lote que muda
sozinho", com notícias de 26 e 27/11. Agora o dia mais recente vem primeiro, e
o `fazer_o_dia` encerra a triagem, o plano e a newsletter abertos de dias
anteriores.

**4. Entrega repetida era recusada.** Quando a resposta demorava, o Claude
reenviava; a primeira já tinha gravado, e a segunda recebia "a tarefa está
entregue e não aceita entrega", que parecia falha de gravação. Agora responde
`ja_registrada` com o próximo passo.

**5. O "faça o dia" esperava a coleta inteira.** Abrir a triagem lê todas as
fontes e busca os vídeos (até 60 s) antes de responder. Agora a abertura tem 25
s; passou, a ferramenta responde "aguardar" e a abertura continua no processo.

**A troca de foto não foi reproduzida.** O upload funcionou nos dois buckets em
02/12, e nenhum registro guardava o motivo: o upload do Reel e do carrossel
devolvia `null` e o texto do Storage ficava no log do contêiner. O upload agora
tenta três vezes e devolve o motivo, a foto da web acima de 9 MB desce de
qualidade (o `public_assets` aceita até 10 MB), e TODA chamada do MCP que falha
ou passa de 20 s vira `platform_events` do tipo `mcp_chamada`, com a ferramenta,
o tempo e o erro. A próxima falha se lê com uma consulta:

```
platform_events?event_type=eq.mcp_chamada&order=created_at.desc
```

**Lição.** Cache por hash de prompt exige prompt determinístico, e `new Date()`
como valor padrão num campo que vai para o prompt é o jeito mais curto de
quebrar isso sem erro nenhum. E "o Claude relata que a plataforma não grava" se
investiga contando linhas no banco antes de mexer em código: as cinco causas
estavam nas linhas de `tarefas_do_claude`.

### 03/12/2026: a chave da deduplicação virou o link da fonte, e 31 matérias saíram sem fonte

**Sintoma.** A auditoria do portal achou 32 matérias com "a fonte está gravada
e não aparece com link": sem seção "Fontes" e sem o link na abertura. Todas do
motor Claude, e só as que vieram do link do dono ou do Google News.

**Causa.** `pautaDaCandidata` montava a pauta com `c.canonicalUrl || c.url`. A
`canonicalUrl` é a CHAVE normalizada da deduplicação, sem esquema
("political.org/2026/11/30/..."). `safeHttpUrl` a recusava, o link da
abertura e a seção "Fontes" sumiam em silêncio, e o `source_urls` da linha,
que vem de outro lugar, continuava certo. Por isso a coluna dizia que havia
fonte e a página não mostrava nenhuma.

**Corrigido.** `enderecoDaFonte` prefere o link com esquema e troca o agregador
pelo endereço que o pacote resolveu. As 23 matérias publicadas que tinham URL
ganharam a seção por script; as 8 sem URL nenhuma ficaram como estão.

**Lição.** Campo que serve de chave não serve de endereço, mesmo quando os dois
parecem a mesma URL. E é a "regra que lê uma chave e grava outra" com outro
rosto: a coluna gravada e o HTML renderizado vinham de campos diferentes.

### 03/12/2026: o Listmonk não envia nada desde 02/12, e a inscrição parece funcionar

**Sintoma.** Nenhum visível. A inscrição pelo site responde "pronto", o lead
é gravado, o assinante entra no Listmonk. Achado lendo `GET /api/logs` do
Listmonk durante um teste de inscrição.

**Causa.** O SMTP foi trocado para o Office 365 em 02/12 às 20:43 (horário do
servidor), e toda tentativa de envio volta `535 5.7.139 Authentication
unsuccessful`. A lista `sitelist` é de dupla confirmação (decisão de 14/10),
então quem se inscreve fica `unconfirmed` esperando um e-mail que nunca sai,
e a campanha da newsletter também não sairia.

**O que fazer.** A senha (ou a permissão de SMTP AUTH da caixa no Microsoft
365) se conserta no painel do Listmonk, nunca por `PUT` na API (ver "O que não
fazer" no CLAUDE.md). A conferência é `GET /api/logs` sem nenhum `535` depois
de uma inscrição de teste.

**A causa, achada em 04/12/2026.** Não era a senha: duas senhas certas (o
Outlook entrava direto, sem MFA) voltaram o mesmo `535`. O Microsoft 365 do
domínio é o da GoDaddy ("E-mail e Office", conta de Breno Fernandes), e há DUAS
chaves de SMTP. A da caixa (`newsletter@` → Gerenciar → Configurações avançadas
→ Autenticação SMTP) estava ligada. A da ORGANIZAÇÃO, no admin do Exchange
(Configurações → Fluxo de e-mail → "Desabilitar o protocolo SMTP AUTH para sua
organização"), estava marcada, e ela vence a da caixa. O dono desmarcou.

Duas armadilhas do caminho: o admin do Exchange aberto pelo painel da GoDaddy
entra com a conta Microsoft que já está logada no navegador (abriu o da LIV,
`liv.law`), então ele tem de ser aberto numa janela anônima logada como
`newsletter@euajournal.com`. E a caixa está em "Avaliação gratuita do Email
Essentials": quando o teste vencer, o envio para junto.

**Lição.** No Microsoft 365, "SMTP ligado" na caixa não prova nada: a chave da
organização desliga por cima, e o erro é o mesmo de senha errada.

**Lição.** "A inscrição entrou na lista" não prova que a pessoa vai receber.
Quem envia é o SMTP, e o único lugar que diz se ele funciona é o log do
Listmonk.

**Desfecho, 04/12/2026: o carteiro virou a Brevo.** Com a chave da
organização desmarcada no Exchange, o `535` continuou por mais de uma hora
(medido de 4 em 4 minutos). O dono decidiu trocar o SMTP do Listmonk pela
Brevo (`smtp-relay.brevo.com:587`, STARTTLS), com o domínio `euajournal.com`
autenticado na Brevo pelos registros na Cloudflare. O Listmonk continua sendo
a ferramenta: lista, campanha e dupla confirmação não mudaram, só quem entrega.
Conferido pelo registro de envios da Brevo e pelo log do Listmonk sem `535`.
Os dois inscritos que ficaram sem a confirmação receberam o reenvio
(`POST /api/subscribers/:id/optin`) no mesmo dia. O endereço público do
Listmonk é `listmonk.euajournal.com`; o `LISTMONK_URL` do serviço web aponta
para o nome interno do contêiner, que só resolve dentro da VPS.

### 03/12/2026: pauta largada em "coletando" nunca mais era coletada

**Causa.** O coletor local só pega pauta `pendente`. Se ele fecha no meio
(notebook fechado, janela encerrada), a pauta fica `coletando` para sempre.

**Corrigido.** `coletando` sem notícia há mais de 10 minutos volta a ser
coletada, e o coletor não retoma a que ele mesmo acabou de fazer
(`reuters-scraper`, PR #10).

### 07/12/2026: a triagem apagava o texto da Reuters que o coletor tinha gravado

**Sintoma.** Na produção de 08/12, o `extrair_pacote` das pautas da Reuters
chegou com o texto vazio, embora o coletor tivesse gravado a matéria inteira.

**Causa.** O coletor grava a candidata sem classificação, com o texto em
`metadata_json.texto_da_fonte`. Quando a triagem do Claude classifica,
`gravarNovas` completa a linha (o caminho de 13/10, das candidatas sem
crédito) e regravava `metadata_json` só com o que a classificação traz mais a
verificação. `texto_da_fonte`, `origem` e `fonte` sumiam.

**Corrigido** no PR #221: a linha completada parte do `metadata_json` que já
estava no banco. As 20 linhas de 08/12 foram restauradas por script, relendo a
Reuters com o perfil do Chrome do coletor (uma, a do recall da Ford, voltou com
342 caracteres).

**No mesmo PR.** A régua `COUNTRY_UNCLEAR` não reconhecia "US$", Tesla, Musk nem
Nvidia como marca dos EUA, e a manchete da fusão Tesla e SpaceX só passou com
"as empresas americanas de Musk", que é enchimento.

**Lição.** É a "regra que lê uma chave e grava outra" com o campo inteiro:
quem completa uma linha que outro escritor criou precisa partir do que está no
banco, e não do que ele mesmo sabe. A fonte nova (o coletor) passou a ser mais
um escritor de `metadata_json`, e o caminho de completar nunca soube disso.

### 09/12/2026: nenhum Reel do YouTube desde 30/11, e o painel não avisava

**Sintoma.** Achado no ensaio do dia antes da Bruna: os três Reels de vídeo
escolhidos falharam no preparo. Contando no banco, todo candidato do YouTube
falhou desde 30/11 com o mesmo motivo, "Sign in to confirm you're not a bot".

**Causa.** O YouTube passou a barrar o IP do servidor. O yt-dlp do worker não
tinha conta nenhuma, e o motivo só ficava em `reels_candidatos.motivo`.

**Corrigido.** `YTDLP_COOKIES` (o cookies.txt de uma conta secundária do
YouTube, cru ou em base64) no worker; `argsDeCookies` passa `--cookies` às duas
chamadas do yt-dlp. O yt-dlp subiu para 2026.12.06.

**Lição.** Com a regra de 80% de Reel de vídeo, a descoberta que acha vídeo e o
worker que não consegue baixar é um dia sem Reel que parece dia sem vídeo bom.
Antes de um ensaio de produção, contar os candidatos `falhou` por motivo.

**Atualização de 11/12/2026: os cookies não bastam mais.** Com um cookie novo
no worker e deploy feito, os quatro Reels do YouTube do plano falharam de novo
com "not a bot". O YouTube recusa o IP da VPS, conta ou não conta. No Mac de
quem produz o dia o mesmo vídeo baixa sem cookie nenhum. O dia saiu baixando à
mão no Mac e subindo por `/videos/arquivo`, o que criou candidatos novos e
perdeu o `origem_id` do vídeo. Corrigido: o coletor do computador lê
`GET /api/admin/acervo-worker/youtube` (candidato do YouTube `falhou` pelo
bloqueio, 36 horas), baixa os primeiros 240 s, sobe o MP4 e devolve o endereço
no POST da mesma rota; o worker prepara o MESMO candidato com
`metricas.baixado_pelo_coletor`, sem yt-dlp. A legenda automática do YouTube
é opcional: no teste ela voltou 429 e derrubava o download junto, então é
pedida à parte e, sem ela, o whisper transcreve.

### 09/12/2026: todo Reel gravou zero cortes de cena desde novembro

**Sintoma.** No primeiro Reel com a voz (Musk, vídeo da Reuters), o gancho
entrou por cima do entrevistador e do plano aberto da sala, e não sobre o Musk.

**Causa.** `cortesDeCena` lia só o stdout do ffmpeg quando ele terminava bem, e
o `showinfo` escreve no stderr. O stderr só era lido quando o comando falhava.
Medido no banco: os dez últimos Reels com `preparo.cenas` tinham a lista vazia.
Sem cortes, `encaixarVoz` adiantava o trecho sem saber que havia troca de cena
no caminho, e a tarefa `escrever_reel` não mostrava os cortes ao Claude.

**Corrigido.** `spawnSync` lendo os dois canais, e um teste que gera um vídeo
com uma troca de cena e exige que ela seja achada.

**Lição.** Função que lê a saída de outro programa se testa contra o programa,
não só contra o texto que se imagina que ele escreve: `tempoDosCortes` tinha
teste e passava, com um texto que nunca chegava a ela.

### 10/12/2026: o Supabase da VPS subiu com as chaves do exemplo, e um build quebrado foi mergeado

**Sintoma 1.** O primeiro Supabase próprio, no EasyPanel, subiu e recebeu a
cópia do banco aceitando a chave `service_role` de demonstração, que é pública.
Ficou cerca de dois minutos assim, só alcançável pelo IP com o nome certo (o
registro de DNS ainda não existia), e foi parado.

**Causa.** A caixa "Ambiente" do serviço já estava preenchida com o
`.env.example` quando o dono foi colar as chaves novas, e a colagem não
substituiu o conteúdo. O banco grava as senhas dos papéis internos na primeira
vez que liga, então trocar o ambiente depois não basta.

**Corrigido.** O banco passou para uma pasta de dados nova (`data-v2`, volume
`db-config-v2`), nascida com as chaves certas. A conferência que pegou foi
comparar a impressão digital da chave no contêiner do Kong com a gerada, sem
imprimir nenhuma das duas.

**Sintoma 2.** O PR que pôs `infra/supabase` no repositório levou junto as
funções Deno do Supabase, e o `next build` passou a falhar com
`Cannot find name 'Deno'`. Um PR seguinte foi mergeado com o build quebrado.

**Causa, de método.** O comando era `npm run build | grep ... | head && git
commit ...`: o código de saída que o `&&` via era o do `head`, não o do build.
É a lição de "filtrar a saída do verificador" com outro rosto.

**Corrigido.** `tsconfig.json` exclui `infra/`. Nenhum deploy aconteceu entre
os dois PRs, e o site não foi afetado.

**Lição.** Antes de subir serviço com segredo, conferir o valor que o
contêiner recebeu, por impressão digital, e não o que se pediu para colar. E
verificador encadeado com `&&` precisa do próprio código de saída, nunca o de
um `grep` ou `head` no meio.

### 15/12/2026: a Meta recusou nove posts aprovados, e nenhum voltava sozinho

**Sintoma.** Das 14:30 de 15/12 às 8:15 de 16/12 todo post falhou com "(#10)
Requires instagram_content_publish permission". Em 08/12, também a partir das
14:30, outros 12 tinham falhado com "Object does not exist / missing
permissions". Nos dois casos voltou sem mudança no código nem no token.

**Causa provável, ainda não provada.** O dono moveu o `@eua.journal` para a BM
da Imigrar, e o app e o usuário do sistema que publica ("Sistemaia") ficaram na
BM Para Testes. Desde então o acesso depende do compartilhamento entre as duas
empresas. Falta casar a data da mudança com a das falhas. O token era válido e
tinha a permissão o tempo todo: a permissão do TOKEN e o acesso à CONTA são
coisas diferentes, e `debug_token` só mostra a primeira.

**Corrigido.** A recusa de permissão na criação do container deixou de ser
`failed`: o post volta para a agenda 30 minutos depois, sem colar em outro e
fora da madrugada, por até 24 horas (`instagram/nova-tentativa.ts`). Só antes
de publicar, porque ali tentar de novo não duplica post.

**Lição.** Falha de plataforma externa que se resolve sozinha não pode ter um
estado final como primeira resposta. Os 12 de 08/12 já tinham mostrado isso.

### 16/12/2026: mover o recorte da capa devolvia a mesma arte

O revisor de arte pediu `mover_recorte` em três capas, a plataforma respondeu
"refazendo" e o arquivo saiu com o mesmo SHA-256. O foco era gravado e chegava
ao slide (`bg_focus`), mas a gramática do jornal chamava `photo(foto)` sem ele:
só o miolo lia. É o campo que existe e ninguém desenha. Corrigido em
`variants.ts`, com teste. No mesmo dia, a etiqueta "TPX IMAGES OF THE DAY" da
Reuters saía como nome de fotógrafo no crédito.

### 16/12/2026: mudar um post de dia fazia o dia inteiro ser redesenhado a cada passo

No teste de produção na nuvem, seis chamadas do conector passaram de 60 s e
esgotaram o tempo. Os posts do plano de 17/12 tinham sido levados para o dia 16,
e `postAgendado` só procurava do dia do plano para a frente: cada passo
redesenhava todos eles, por volta de 110 s, e a gravação os recusava no fim, por
repetição. Os mesmos posts ainda ocupavam o teto de carrosséis do dia 17. As
duas leituras agora olham 7 dias para trás. No mesmo teste, o Reel do plano de
amanhã abria a escrita e a revisão com a data de HOJE (`projectToday`), e quem
produzia amanhã terminava sem ver a revisão: a data do plano vai em
`metricas.data_do_plano`.

**Lição.** Mover uma peça de dia é mais um jeito de ela sumir de toda leitura
filtrada por data. E passo lento sem tarefa nova é trabalho refeito: medir por
dependência do diretor, com as escritas travadas, achou em um minuto.

### 17/12/2026: o 403 da AP na VPS era uma extensão de VPN no Chrome do contêiner

**Sintoma.** A AP respondia 403 de vez em quando ao coletor da VPS, e a mesma
página abria no Mac. **Causa.** O Chrome do contêiner tinha uma extensão de VPN
gratuita, instalada à mão em 16/12: o contêiner saía por um IP do Brasil e o
Chrome, por um IP compartilhado dos EUA, que a AP recusava. **Corrigido** em
`reuters-scraper` (`vps/supervisor.py`): o Chrome sobe com
`--disable-extensions`. A extensão continua instalada e tirar a opção a religa.

Três perdas silenciosas saíram na mesma investigação. A plataforma lê 40 vídeos
por envio, e o coletor marcava todos como enviados: agora cada site tem a sua
entrega, e só o aceito é marcado. Vídeo velho no topo da lista da AP encerrava a
rodada: agora ele entra em `_videos_vistos.json` e a rodada segue. E a Reuters
publica o mesmo vídeo com e sem barra no fim do endereço, o que virava dois
candidatos.

**Lição.** Bloqueio intermitente por IP se investiga comparando o IP do contêiner
com o IP que o NAVEGADOR usa: são dois caminhos de rede.
