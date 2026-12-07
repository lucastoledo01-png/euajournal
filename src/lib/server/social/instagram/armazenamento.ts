import { getSupabaseAdminClient } from "../../supabase-admin";

/**
 * Subir um PNG para o Storage, e nada além disso.
 *
 * Isto morava dentro de `opendesign-renderer.ts`, que importa o banco de fotos
 * de estoque. Qualquer módulo que precisasse apenas subir um arquivo puxava,
 * de carona, o caminho de foto de banco para dentro do seu grafo de imports.
 *
 * Para o ramo social-v2 isso não é detalhe de organização: a garantia de que
 * ele nunca alcança foto de banco nem geração por IA é provada lendo o grafo
 * de imports. Se ele importasse o renderizador antigo só para usar esta
 * função, a prova viraria encenação.
 */
export async function subirPngParaStorage(
  pngBuffer: Buffer,
  filepath: string,
): Promise<string | null> {
  return subirArquivoParaStorage(pngBuffer, filepath, "image/png", "public_assets");
}

/**
 * O mesmo upload para qualquer arquivo e bucket. O Reel precisa disso: o MP4
 * passa do teto de 10 MB do `public_assets` e mora no bucket `reels`.
 */
export async function subirArquivoParaStorage(
  buffer: Buffer,
  filepath: string,
  mime: string,
  bucket: string,
): Promise<string | null> {
  const r = await subirArquivoComMotivo(buffer, filepath, mime, bucket);
  return "url" in r ? r.url : null;
}

/**
 * O upload que diz por que falhou, e tenta de novo (02/12/2026).
 *
 * A troca de foto da Bruna falhava com "erro de armazenamento" e mais nada: o
 * motivo do Storage ia para o log do contêiner, que ninguém alcança. Agora a
 * falha volta com o texto do Storage, e a falha passageira (rede, tempo
 * esgotado, 5xx) é tentada mais duas vezes antes de virar erro.
 */
export async function subirArquivoComMotivo(
  buffer: Buffer,
  filepath: string,
  mime: string,
  bucket: string,
  tentativas = 3,
): Promise<{ url: string } | { erro: string }> {
  let ultimo = "";
  // O corpo vai numa cópia própria (07/12/2026): a foto da web passada pelo
  // sharp no contêiner chegava ao upload sobre memória compartilhada, e o
  // fetch recusava com "SharedArrayBuffer is not allowed". Copiar custa um
  // arquivo de até 10 MB e vale para todo chamador.
  const corpo = Uint8Array.from(buffer);
  for (let i = 0; i < tentativas; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1_500 * i));
    try {
      const supabase = getSupabaseAdminClient();
      const { error } = await supabase.storage.from(bucket).upload(filepath, corpo, { contentType: mime, upsert: true });
      if (error) {
        ultimo = error.message;
        console.warn("[STORAGE UPLOAD WARN]", bucket, filepath, error.message);
        // Recusa de regra (tamanho, tipo) não muda tentando de novo.
        if (/size|exceed|mime|type|not allowed|invalid/i.test(error.message)) break;
        continue;
      }
      const url = supabase.storage.from(bucket).getPublicUrl(filepath).data.publicUrl;
      if (url) return { url };
      ultimo = "o Storage não devolveu o endereço público";
    } catch (err) {
      ultimo = err instanceof Error ? err.message : String(err);
      console.warn("[STORAGE EXCEPTION]", bucket, filepath, ultimo);
    }
  }
  return { erro: `${bucket}: ${ultimo || "falha sem motivo"} (${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB)` };
}
