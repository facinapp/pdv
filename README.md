# facin-pdv

Piloto de produção do PDV do [facin.app](https://facin.app) para bares, lanchonetes e pequeno varejo.

Stack: Hono + D1 (Cloudflare) + Preact + Tailwind 4 + Vite + TypeScript.

Base de domínio: fork de FinOpenPOS (MIT). Sem módulo fiscal.

## Comandos

```bash
npm install
npm test
npm run build
```

## Deploy

O orquestrador cria o D1 (`db-pdv`), preenche `database_id` e `CF_ACCESS_AUD` no `wrangler.toml`, faz o deploy do Worker `facin-pdv` e cria a aplicação Access. Não rode deploy a partir deste repositório no fluxo do piloto.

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
