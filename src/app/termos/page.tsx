import type { Metadata } from "next";
import { PaginaInstitucional, type SecaoInstitucional } from "@/components/PaginaInstitucional";
import { MARCA } from "@/lib/marca";

export const metadata: Metadata = {
  title: `Termos de uso | ${MARCA.nome}`,
  description: `As regras de uso do portal, da newsletter e dos perfis do ${MARCA.nome}.`,
  alternates: { canonical: `${MARCA.site}/termos` },
};

const SECOES: SecaoInstitucional[] = [
  {
    titulo: "O que é o serviço",
    paragrafos: [
      `O ${MARCA.nome} publica notícias e conteúdos informativos sobre os Estados Unidos, em português, no portal, na newsletter e nas redes sociais. O acesso é gratuito.`,
    ],
  },
  {
    titulo: "Conteúdo informativo",
    paragrafos: [
      "O conteúdo tem finalidade jornalística e informativa. Ele não é orientação jurídica, financeira, tributária, migratória nem de qualquer outra natureza profissional. Antes de tomar uma decisão, procure um profissional habilitado.",
      "Fazemos o possível para publicar informação correta e atual, com as fontes citadas, mas não garantimos que todo conteúdo esteja livre de erros ou continue atual depois da publicação.",
    ],
  },
  {
    titulo: "Propriedade do conteúdo",
    paragrafos: [
      `Os textos, a marca e o projeto visual do ${MARCA.nome} são protegidos por direitos autorais. Você pode compartilhar os links e citar trechos curtos com o crédito e o link para a matéria original. A reprodução integral ou o uso comercial dependem de autorização.`,
      "Fotos, vídeos e outros materiais de terceiros pertencem aos seus autores e são usados com o crédito indicado.",
    ],
  },
  {
    titulo: "Newsletter",
    paragrafos: [
      "Ao assinar, você concorda em receber os e-mails da newsletter. Você pode cancelar a qualquer momento pelo link que está no fim de todo e-mail.",
    ],
  },
  {
    titulo: "Links e serviços de terceiros",
    paragrafos: [
      "O portal e a newsletter trazem links para sites e ferramentas de terceiros, inclusive de parceiros. Não controlamos esses serviços e não respondemos pelo conteúdo, pelas práticas nem pela disponibilidade deles.",
    ],
  },
  {
    titulo: "Uso adequado",
    paragrafos: [
      "Não é permitido usar o portal para atividades ilegais, tentar acessar áreas restritas, sobrecarregar o serviço ou copiar o conteúdo em massa por meios automatizados sem autorização.",
    ],
  },
  {
    titulo: "Responsabilidade",
    paragrafos: [
      "O serviço é oferecido no estado em que se encontra. Na medida permitida pela lei, não respondemos por danos decorrentes do uso do conteúdo ou da indisponibilidade temporária do portal.",
    ],
  },
  {
    titulo: "Privacidade",
    paragrafos: ["O tratamento dos seus dados está descrito na política de privacidade, disponível no rodapé do portal."],
  },
  {
    titulo: "Mudanças nestes termos",
    paragrafos: [
      "Estes termos podem ser atualizados. A data da versão em vigor fica no topo desta página, e continuar usando o serviço depois de uma mudança significa aceitar a nova versão. Vale a legislação brasileira.",
    ],
  },
];

export default function TermosPage() {
  return (
    <PaginaInstitucional
      titulo="Termos de uso"
      atualizadaEm="9 de dezembro de 2026"
      introducao={`Estes termos valem para quem lê o portal, assina a newsletter ou acompanha os perfis do ${MARCA.nome}. Ao usar o serviço, você concorda com eles.`}
      secoes={SECOES}
    />
  );
}
