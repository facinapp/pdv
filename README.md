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
