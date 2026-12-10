# Supabase do eua.journal na VPS

Cópia do compose do modelo Supabase do EasyPanel (`easypanel-io/compose`,
ref `18-05-2026`, pasta `supabase/code`), com UMA mudança: o Postgres é o 17
(`supabase/postgres:17.6.1.084`), a mesma versão maior do banco gerenciado de
onde os dados vêm. O modelo do EasyPanel sobe o 15, e um dump do 17 não volta
com segurança num 15.

Por que não usar o modelo direto (10/12/2026): ele sobe na hora com as chaves
de demonstração do `.env.example`, que são públicas, num servidor que também
roda os sistemas da LIV.

Como o serviço é criado no EasyPanel, projeto `euajournal`:

- Serviço do tipo Compose, fonte Git: este repositório, branch `main`,
  caminho `/infra/supabase`, arquivo `docker-compose.yml`.
- Ambiente: o `.env.example` com TODOS os segredos trocados por valores novos,
  colados pelo dono. Nada de segredo neste repositório.
- Domínio: `db.euajournal.com` apontando para o serviço `kong`, porta 8000.
  Nenhuma porta do Postgres fica pública.

Backup: o banco gerenciado tinha backup diário; aqui não há. Ver o roteiro de
migração antes de trocar o tráfego.
