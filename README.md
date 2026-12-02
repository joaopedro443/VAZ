# CondoPass

Aplicação React com Vite, publicada como site estático no Vercel e usando Supabase para autenticação, banco de dados e comunicação em tempo real.

## Configuração do Supabase

1. Crie um projeto no Supabase.
2. Em um projeto Supabase novo, execute uma única vez no **SQL Editor** o arquivo `supabase/migrations/202612020001_condopass.sql`.
3. Em **Authentication → Sign In / Providers → Email**, mantenha o provedor de e-mail ativo. Para permitir acesso logo após o cadastro, desative a confirmação de e-mail.
4. Copie a URL do projeto e a chave **Publishable** (ou a chave legada `anon`). Nunca use a chave `secret` ou `service_role` no front-end.

## Rodar localmente

Copie `.env.example` para `.env`, preencha os valores do Supabase e execute:

```powershell
npm.cmd install
npm.cmd run dev
```

O Vite informará o endereço local. Para testar chamadas de áudio, use um endereço HTTPS e permita o acesso ao microfone. Algumas redes exigem um servidor TURN para estabelecer chamadas.

## Publicar no Vercel

Importe o repositório no Vercel. A configuração `vercel.json` usa `npm run build` e publica a pasta `dist`; as rotas do React são reescritas para `index.html`.

Em **Settings → Environment Variables**, cadastre:

- `VITE_SUPABASE_URL`: URL do projeto Supabase.
- `VITE_SUPABASE_ANON_KEY`: chave Publishable (ou a chave legada `anon`).

Use os ambientes desejados (Production e Preview) e faça um novo deploy após salvar. Não envie o arquivo `.env` ao GitHub.

## Recursos e dados existentes

O React usa Auth, tabelas com RLS, mensagens em tempo real e sinalização de chamadas WebRTC no Supabase. Contas e passes da versão anterior, que ficavam no `localStorage`, não são migrados automaticamente; contas devem ser recriadas no novo sistema.
