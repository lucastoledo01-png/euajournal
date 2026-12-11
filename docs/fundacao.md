# A fundação do eua.journal

Aprovada pelo dono em 11/12/2026 (pilares na ordem abaixo; voz de jornal no
Instagram e de conversa na newsletter; os óculos do Google corrigidos: a pauta
era boa, o erro foi a foto e o jeito de contar). Em código:
`src/lib/server/editorial/fundacao.ts`, lida pelo plano, pelo complemento,
pelo post, pela matéria e pelo Reel do motor Claude.

Nada aqui é novo: cada linha diz de onde veio. O que contradisser uma decisão
do `decisoes.md` está errado aqui, não lá. A linha editorial que os prompts já
usam continua em `src/lib/server/editorial/linha-editorial.ts`; esta fundação
não é uma segunda cópia dela, é o que fica em volta (perfil, voz, pilares e
anti-exemplos). Quando entrar em código, ela importa a linha de lá.

## 1. O que o perfil é

- Um jornal dos Estados Unidos, em português, para brasileiros. Não é perfil
  de imigração. *(decisoes.md: "A publicação é sobre os ESTADOS UNIDOS",
  16/09; "Imigração sai da pauta", 05/10)*
- Três canais com a mesma apuração e vozes próprias: Instagram, newsletter e
  portal. Nenhum herda o texto do outro. *("Três ramos", 05/10)*
- Sem política brasileira: a relação Brasil e EUA entra pelo dinheiro
  (tarifa, comércio, dólar, empresa brasileira lá), nunca pela disputa
  partidária. *("O Instagram é 80% Reel...", 09/12)*

## 2. Quem lê, e o que ele quer resolver

- O brasileiro que pensa em morar nos EUA e acompanha o país para tomar
  decisões de dinheiro e de carreira. *(linha-editorial.ts,
  DESCRICAO_DO_LEITOR, 14/10)*
- Ele rola o feed e decide em um segundo. Reconhece Trump, Musk, Bezos,
  Jensen Huang, Bill Gates; reconhece IA, big tech, NASA, Wall Street,
  dólar, bitcoin, GTA. Não reconhece economista do Fed, deputado americano
  nem analista de TV. *(memória termômetro da pauta, 10/12)*
- O trabalho que ele contrata o perfil para fazer: entender, em linguagem de
  brasileiro, o que está mudando lá e o que isso muda no plano dele.
  *(linha-editorial.ts, LEITOR)*

**O portão:** "o brasileiro se interessa?" Se o sim precisa de esforço, a
resposta é não. *(decisão do dono no desenho, 11/12; PERGUNTA_DO_LEITOR)*

## 3. Os pilares, em ordem

1. Brasil e EUA pelo bolso: dólar, tarifa, exportação, empresa ou
   profissional brasileiro lá. *(plano.ts, critérios; auditoria de 02/12:
   mediana de 2.266 views contra 265)*
2. Gente conhecida no centro. *(termômetro, 10/12)*
3. Grande assunto de massa: IA e robôs, big techs, NASA, Wall Street, cripto,
   ataque hacker, cultura pop com dinheiro em jogo. *(termômetro, 10/12)*
4. O que está quente agora, de hoje ou de ontem. *(memória timing da pauta,
   06/11; "só as últimas 24 horas", 07/12)*
5. Utilidade para quem quer trabalhar, investir ou morar lá: salário,
   profissão, custo de vida. *(plano.ts, critério 4)*

Pauta fria (nenhum dos cinco) só entra sem alternativa, e dita como fria.
*(termômetro, 10/12)*

## 4. A voz

- A publicação fala, não relata: conversa entre duas pessoas informadas,
  parágrafo curto, zero emoji, zero gíria. *(decisoes.md, "Voz")*
- O texto fala do FATO, nunca da reportagem ("a fonte não informa" é
  proibido). Silêncio é resultado válido. *(decisoes.md, "Voz")*
- Português primeiro. Termo americano vira o que ele é em português. O título
  se entende sem saber inglês. *(LEITOR, 14/10)*
- Quem não é conhecido aqui entra apresentado pelo cargo e pela empresa.
  *(LEITOR; regras do dono depois da fila de 07/10)*
- Manchete: quem, o que fez, quanto. Ator, verbo no presente, fato, escala.
  *(regra 6 do dono, 02/12; método do Not Journal, 06/10)*
- "EUA" não é enchimento: num perfil sobre os EUA, "na Câmara dos EUA" e
  "Amazon, dos EUA," sobram. *(regra 8 do dono, 10/12; reprovação do
  Ellison, 11/12)*
- Dinheiro em US$ com número brasileiro; real com duas casas. *("Dólar em
  US$", 06/10; fila de 10/12)*
- Sem travessão em nada. *(CLAUDE.md)*

## 5. Os anti-exemplos (o que o dono reprovou, com as palavras dele)

| peça | o que estava errado | a regra |
|---|---|---|
| "Larry Ellison defende na Câmara dos EUA contrato cujo custo subiu para 27 bilhões" (11/12) | não diz que contrato é, nem por que importa; "dos EUA" sobra | o briefing de ângulo: interesse e contexto antes de escrever |
| Reel do Jim Cramer sobre o Fed (11/12) | "não tem muito contexto para quem está no Brasil" | o portão "o brasileiro se interessa?" vale para vídeo |
| Reel do Jensen Huang chegando à audiência (11/12) | mostra a pergunta e não a resposta | clipe é um pensamento completo |
| Reel do salário de US$ 1 do Huang (11/12) | a voz leu "mil dólares" | dinheiro por extenso na narração |
| Carrossel dos óculos do Google (11/12) | a pauta era boa (produto de big tech); a foto ampliada escondia o produto e o texto não contava o que ele faz | o objeto inteiro na foto, e o texto diz para que ele serve |
| Reels de economista do Fed e "AOC vai disputar o Senado em 2028" (10/12) | nome que o brasileiro não reconhece | termômetro: gente conhecida e grande assunto |
| Perfil do Buffett três dias depois da morte; Calçada da Fama (04/12) | anedota sem efeito na vida do leitor; assunto velho | relevância e fato de hoje |
| Carrossel montado como vídeo (09/12) | "ninguém faz isso" | post é carrossel; Reel é vídeo real |
| Foto do casamento na pauta do Caiado (06/10) | cena genérica no lugar do protagonista | a foto mostra quem a manchete nomeia |

## 6. Antiexemplos novos

Ao reprovar uma peça no painel, marque **Antiexemplo** quando o erro vale para
o perfil inteiro. A peça e o motivo entram na lista que o editor-chefe e quem
escreve leem todo dia (as 12 mais recentes, antes das fixas acima).
