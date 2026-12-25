-- Segurança antes da venda no thelinkpays (25/12/2026).
--
-- Para bancos NOVOS, src/server/schema.sql já cria tudo. Para o D1 que já
-- existe: wrangler d1 migrations apply db-pdv --remote
--
-- O que muda:
--  - Pix por loja (antes vinha de FACIN_PIX_* do Worker, igual para todas
--    as lojas). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; as outras lojas cadastram o delas em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, cadastro e pedido público.
--  - Pedido da vitrine só baixa estoque quando o dono confirma
--    (`pedidos.estoque_baixado`; os pedidos que já existem ficam com 1,
--    porque já baixaram ao serem feitos).
--  - Endereço antigo reservado depois da troca (`slugs_antigos`).
--  - Linha em `tenants` para as lojas antigas que não têm (fim do arquivo).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
ALTER TABLE pedidos ADD COLUMN estoque_baixado INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
-- Lojas antigas (setup de PIN, modo piloto) têm acesso e dados, mas não têm
-- linha em `tenants`: sem ela a vitrine responde 404 e o endereço parecia
-- livre para outra loja. Cria a linha que falta (nome e WhatsApp vazios).
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM tenant_contas WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
