# facin.app · pdv

Ponto de venda, catálogo público e caixa para bares, lanchonetes e pequeno varejo (sem nota fiscal). Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-pdv`, D1 `db-pdv`; o `wrangler.toml` ainda descreve o ambiente como piloto em workers.dev.

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 55 testes, ~4 s
npm run build    # vite build, gera dist/ em ~1 s
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (imports com `.ts`, `node:sqlite` sem tipos), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda os dois em todo PR.

## Mapa

- `src/server/index.ts`: monta o app Hono e a guarda de `/api/*`. Ficam sem login só `/api/public/*` e a lista `ABERTO`.
- `src/server/routes/`: uma rota por área (`public`, `owner`, `auth`, `plano`, `thelinkpays`, `settings`, `mensagens`, `lembretes`, `retencao`, `privacidade`).
- `src/server/lib/`: regras de negócio. `tenancy.ts` resolve a loja do pedido, `auth.ts` valida o dono (token da conta, PIN ou Cloudflare Access), `owner-crypto.ts` faz hash e token, `thelinkpays.ts` e `plg*.ts` cuidam do plano e dos limites, `vendas.ts`, `pedidos.ts`, `estoque.ts` e `caixa.ts` são o PDV.
- `src/server/schema.sql`: o schema inteiro. O Worker não aplica este arquivo (em runtime só cria as tabelas de plano, `ensurePlg` em `lib/plg.ts`, e semeia a loja `default`, `seed.ts`); os testes sobem o arquivo num SQLite em memória (`test-db.ts`).
- `migrations/`: migrações do D1 (`migrations_dir` no `wrangler.toml`). Hoje só `0001_plg.sql`.
- `src/client/`: painel em Preact e Tailwind 4. `public/` são as telas sem login (landing, vitrine `/p/<slug>`).
- `src/shared/`: código usado pelos dois lados.

Não há código morto: tudo que está versionado é usado pelo Worker, pelo cliente ou pelos testes.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada loja cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`produto_id`, `cliente_id`, `pedido_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
   Estado atual: o tenant das rotas do dono vem de `?tenant=` ou do header `x-facin-tenant` (`lib/tenancy.ts:25-29`), não do token; um JWT do Access vale para qualquer tenant (`lib/auth.ts:124-126`); os JOINs de `routes/owner.ts:115,123,138` e `routes/mensagens.ts:18,70` não repetem `tenant_id` na tabela unida.
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: ainda há modo piloto (sem token, sem Access configurado e sem PIN, `verifyOwner` libera a loja: `lib/auth.ts:129-133`); `/api/owner/setup` está em `ABERTO` e cria o PIN sem login (`index.ts:47`, `routes/owner.ts:34-43`); `/api/auth/google` não verifica o id_token (`routes/auth.ts:40-53`, `120-135`); `FACIN_OWNER_PIN` global vale para qualquer loja (`lib/auth.ts:88-93`); PIN e senha usam SHA-256 de uma passada e não há limite de tentativas (`lib/owner-crypto.ts:46-50`).
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: `/api/public/meus-pedidos` lista pedidos só com o telefone (`routes/public.ts:55-68`); `/api/public/pedidos` não tem limite e cada pedido baixa estoque. Nenhuma rota pública chama o thelinkpays (cumprido).
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho.
   Estado atual: `POST /api/owner/plano` só é barrado quando `THELINKPAYS_SECRET` existe (`routes/thelinkpays.ts:15-20`); sem o secret, o dono marca `pago` sozinho (`routes/plano.ts:13-21`).
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Pix e WhatsApp da loja devem vir da configuração da loja. Estado atual: o Pix vem de `FACIN_PIX_*` global (`routes/public.ts:18-23`).

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a loja B tentando ler a loja A e recebendo 404 ou 401).

## Testes

Não há cliente de teste compartilhado: cada arquivo tem um `setup()` próprio que chama `makeTestDb()` (`src/server/test-db.ts`) e `createApp()`, e faz `app.request(path, init, { DB: db })`. O tenant do teste vai em `?tenant=` ou `x-facin-tenant`; sem token, a loja `default` responde em modo piloto. Os testes ficam em `src/server/*.test.ts` e `src/shared/*.test.ts` (11 arquivos).

## Entrega

- Branch padrão: `main`. O README diz que **cada merge nela publica pelo Workers Builds**. Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1, que já tem tabelas criadas. Inclua a migração em `migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts`, `lib/owner-crypto.ts`, `routes/auth.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
