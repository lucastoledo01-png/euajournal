import { MolduraDoPortal } from "@/components/PortalChrome";

export type SecaoInstitucional = { titulo: string; paragrafos: string[] };

/**
 * Página de texto do portal (termos, privacidade): a moldura de sempre e uma
 * coluna de leitura. Texto genérico de propósito (09/12/2026, pedido do dono):
 * sem razão social nem CNPJ.
 */
export function PaginaInstitucional({ titulo, atualizadaEm, introducao, secoes }: {
  titulo: string;
  atualizadaEm: string;
  introducao: string;
  secoes: SecaoInstitucional[];
}) {
  return (
    <MolduraDoPortal>
      <main className="mx-auto max-w-3xl px-5 pb-20 pt-12 sm:px-6 lg:pt-16">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--portal-vermelho-texto)]">Institucional</p>
        <h1 className="mt-3 text-3xl font-bold leading-tight sm:text-4xl">{titulo}</h1>
        <p className="mt-3 text-sm text-[#52525B]">Atualizada em {atualizadaEm}</p>
        <p className="mt-8 text-base leading-relaxed text-[#27272A]">{introducao}</p>
        {secoes.map((s) => (
          <section key={s.titulo} className="mt-10">
            <h2 className="text-xl font-bold">{s.titulo}</h2>
            {s.paragrafos.map((p, i) => (
              <p key={i} className="mt-4 text-base leading-relaxed text-[#27272A]">
                {p}
              </p>
            ))}
          </section>
        ))}
      </main>
    </MolduraDoPortal>
  );
}
