import type { Metadata } from "next";
import { PaginaInstitucional, type SecaoInstitucional } from "@/components/PaginaInstitucional";
import { MARCA } from "@/lib/marca";

export const metadata: Metadata = {
  title: `Política de privacidade | ${MARCA.nome}`,
  description: `Como o ${MARCA.nome} coleta, usa e protege os seus dados.`,
  alternates: { canonical: `${MARCA.site}/privacidade` },
};

const SECOES: SecaoInstitucional[] = [
  {
    titulo: "Que dados coletamos",
    paragrafos: [
      "Quando você assina a newsletter, guardamos o seu e-mail e, se você informar, o seu nome. Quando você comenta uma palavra-chave no nosso Instagram e pede um conteúdo por mensagem direta, podemos receber o seu nome de usuário e os dados que você mesmo enviar na conversa, como e-mail, nome e telefone.",
      "Ao navegar no portal, e só se você aceitar os cookies de medição, ferramentas de análise registram dados de uso, como as páginas visitadas, o tempo de leitura, o tipo de aparelho e a região aproximada. Se você recusar, essas ferramentas não são ativadas. À parte delas, o portal conta as páginas vistas sem cookies e sem identificar você: guardamos só a página, o site de onde a visita veio e se o acesso foi por celular ou computador.",
    ],
  },
  {
    titulo: "Para que usamos",
    paragrafos: [
      "Usamos o seu e-mail para enviar a newsletter que você assinou e mensagens ligadas a ela, como a confirmação da inscrição. Os dados de navegação servem para entender o que os leitores procuram e melhorar o conteúdo e o portal.",
      "Não vendemos os seus dados pessoais.",
    ],
  },
  {
    titulo: "Cookies e ferramentas de terceiros",
    paragrafos: [
      "O portal usa ferramentas de medição e de anúncios de terceiros, como as do Google, da Microsoft e da Meta, que só são carregadas depois do seu consentimento no aviso de cookies. Você pode mudar a sua escolha a qualquer momento limpando os cookies do navegador.",
      "O envio da newsletter e o atendimento por mensagem direta usam serviços de terceiros que processam os dados em nosso nome, apenas para essas finalidades.",
    ],
  },
  {
    titulo: "Por quanto tempo guardamos",
    paragrafos: [
      "Guardamos os seus dados enquanto você mantiver a inscrição ou enquanto forem necessários para as finalidades acima. Depois disso, eles são apagados ou tornados anônimos, salvo quando a lei exigir que sejam mantidos.",
    ],
  },
  {
    titulo: "Seus direitos",
    paragrafos: [
      "Nos termos da Lei Geral de Proteção de Dados (Lei 13.709/2018), você pode pedir acesso, correção, portabilidade ou exclusão dos seus dados, e revogar o consentimento a qualquer momento.",
      "Para sair da newsletter, use o link de cancelamento que está no fim de todo e-mail. Para os demais pedidos, responda a qualquer e-mail da newsletter ou fale com a gente pelo Instagram.",
    ],
  },
  {
    titulo: "Segurança",
    paragrafos: [
      "Adotamos medidas técnicas razoáveis para proteger os dados contra acesso não autorizado, perda ou alteração. Nenhum sistema é totalmente seguro, mas tratamos as informações com cuidado e acesso restrito.",
    ],
  },
  {
    titulo: "Mudanças nesta política",
    paragrafos: [
      "Esta política pode ser atualizada. A data da versão em vigor fica no topo desta página.",
    ],
  },
];

export default function PrivacidadePage() {
  return (
    <PaginaInstitucional
      titulo="Política de privacidade"
      atualizadaEm="9 de dezembro de 2026"
      introducao={`Esta política explica quais dados o ${MARCA.nome} coleta quando você lê o portal, assina a newsletter ou fala com a gente no Instagram, e o que fazemos com eles.`}
      secoes={SECOES}
    />
  );
}
