import { PainelDoAcervoExterno } from "./PainelDoAcervoExterno";

/** As fotos do acervo externo da VPS para as pautas do plano do dia (02/12/2026). */
export default async function PaginaDoAcervoExterno({ params }: { params: Promise<{ projeto: string }> }) {
  const { projeto } = await params;
  return <PainelDoAcervoExterno slug={projeto} />;
}
