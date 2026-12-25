# facin-pdv

Piloto de produção do PDV do [facin.app](https://facin.app) para bares, lanchonetes e pequeno varejo.

Stack: Hono + D1 (Cloudflare) + Preact + Tailwind 4 + Vite + TypeScript.

Base de domínio: fork de FinOpenPOS (MIT). Sem módulo fiscal.

**Não emite nota fiscal.** O facin PDV registra venda, pedido, estoque e caixa
para controle da loja, mas não emite NF-e, NFC-e nem cupom fiscal. Quem
precisa de nota emite fora daqui. O painel (Plano, Ajustes, Vender) e a
vitrine pública dizem isso.

## Comandos

```bash
npm install
npm test
npm run build
```

## Deploy

O orquestrador cria o D1 (`db-pdv`), preenche `database_id` no `wrangler.toml` e faz o deploy do Worker `facin-pdv`. Não rode deploy a partir deste repositório no fluxo do piloto.

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o app garante hoje (testes em `src/server/seguranca.test.ts`):

- Rotas do dono só com o token da própria loja (assinado com o
  `owner_auth.jwt_secret` dela e com o tenant no claim). Sem modo piloto
  aberto, sem Cloudflare Access, sem `FACIN_OWNER_PIN`/`FACIN_JWT_SECRET`.
- `/api/owner/setup` só cria o primeiro PIN do piloto `default` numa
  instalação nova; uma loja cadastrada cria o PIN logada na conta.
- Login com Google só com o `id_token` conferido no Google
  (`GOOGLE_CLIENT_ID`; sem ele, 503), e liga só pelo `google_sub`: e-mail já
  cadastrado com senha responde 409 (entrar com a senha).
- Limite de tentativas no PIN, na senha e no cadastro (`core/limite.ts`,
  `tentar`: conta antes de conferir, atômico, bloqueio seguido dobra); PIN e
  senha em PBKDF2.
- Pedido público não baixa estoque: o estoque só baixa quando o dono
  confirma o pedido (aberto -> preparo). Limite só por IP em cada loja
  (10/hora, sem teto da loja inteira), no máximo 3 pedidos abertos por
  telefone, 20 unidades por produto, 30 produtos e 100 unidades por pedido.
  Acompanhar pedido com código e telefone, 10 consultas por IP em 15 min.
  Endereço sem loja dá 404 em toda rota pública. A vitrine não mostra custo
  nem estoque exato.
- Plano pago só pelo thelinkpays ou pelo suporte (`/api/suporte/plano`, com
  `FACIN_SUPORTE_TOKEN`); o dono não marca o pago pelo painel.
- Pix e WhatsApp de cada loja em Ajustes; `FACIN_PIX_*`, `FACIN_WHATSAPP` e
  `FACIN_SHOP_NAME` só valem para o piloto `default`.
- `VND-N` e `PED-N` de contador atômico; JOINs filtram `tenant_id` dos dois
  lados; troca de endereço uma vez só, antes do plano pago, levando todas as
  tabelas da loja, e recusada (409) se o endereço novo tem dado em qualquer
  tabela: nunca apaga outra loja.

Migração a aplicar no D1 que já existe, **antes** do merge (cada merge
publica): `wrangler d1 migrations apply db-pdv --remote`
(`migrations/0002_seguranca.sql`).
