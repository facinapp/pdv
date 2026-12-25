-- Schema do piloto PDV (facin.app) — Hono + D1.
--
-- Domínio (da base FinOpenPOS, MIT, adaptado): produtos com estoque,
-- clientes, venda no balcão, pedidos do cardápio público e caixa do dia.
-- Sem módulo fiscal (NF-e / NFC-e fora do escopo facin).
--
-- Todo tenant (loja) vive no mesmo D1 do produto; TODA tabela carrega
-- tenant_id e TODA query filtra por ele. Ver lib/tenancy.ts.
--
-- Status do pedido:
--   aberto -> preparo -> pronto -> entregue
--   aberto/preparo/pronto -> cancelado (devolve o estoque que já baixou)
-- Pedido da vitrine só baixa estoque quando o dono confirma (-> preparo).
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  -- Troca de endereço: uma vez só, antes do plano pago (routes/auth.ts).
  slug_trocado_em TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS tenant_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL DEFAULT '',
  google_sub TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_tenant ON tenant_contas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_google ON tenant_contas(google_sub);
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  retorno_dias INTEGER NOT NULL DEFAULT 30,
  estoque_minimo_padrao INTEGER NOT NULL DEFAULT 5,
  updated_at TEXT DEFAULT (datetime('now')),
  -- Pix da própria loja (FACIN_PIX_* do Worker só vale para o piloto).
  pix_chave TEXT NOT NULL DEFAULT '',
  pix_nome TEXT NOT NULL DEFAULT '',
  pix_cidade TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  estoque_minimo INTEGER NOT NULL DEFAULT 5,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_produtos_tenant ON produtos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_produtos_tenant_cat ON produtos(tenant_id, category);
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clientes_tenant ON clientes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_clientes_tenant_phone ON clientes(tenant_id, phone);
CREATE TABLE IF NOT EXISTS vendas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  cliente_id INTEGER NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  desconto REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'fechada',
  observacoes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vendas_tenant ON vendas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_vendas_tenant_created ON vendas(tenant_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vendas_tenant_identifier ON vendas(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS venda_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  venda_id INTEGER NOT NULL REFERENCES vendas(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL REFERENCES produtos(id),
  quantidade INTEGER NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_venda_itens_tenant ON venda_itens(tenant_id, venda_id);
CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  cliente_id INTEGER NOT NULL DEFAULT 0,
  cliente_nome TEXT NOT NULL DEFAULT '',
  cliente_telefone TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'retirada',
  endereco TEXT NOT NULL DEFAULT '',
  total REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberto',
  origem TEXT NOT NULL DEFAULT 'catalogo_publico',
  observacoes TEXT NOT NULL DEFAULT '',
  forma_pagamento TEXT NOT NULL DEFAULT '',
  pix_confirmado INTEGER NOT NULL DEFAULT 0,
  termo_aceito INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  -- 1 = o estoque deste pedido já foi baixado. O pedido da vitrine nasce com
  -- 0 e só baixa quando o dono confirma (aberto -> preparo). O padrão é 1
  -- porque os pedidos antigos já baixaram ao serem feitos (lib/pedidos.ts).
  estoque_baixado INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant ON pedidos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant_status ON pedidos(tenant_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_tenant_identifier ON pedidos(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS pedido_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL REFERENCES produtos(id),
  nome TEXT NOT NULL DEFAULT '',
  quantidade INTEGER NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedido_itens_tenant ON pedido_itens(tenant_id, pedido_id);
CREATE TABLE IF NOT EXISTS caixa_movimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  data TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'entrada',
  valor REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT 'dinheiro',
  descricao TEXT NOT NULL DEFAULT '',
  venda_id INTEGER NOT NULL DEFAULT 0,
  pedido_id INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_caixa_tenant_data ON caixa_movimentos(tenant_id, data);
CREATE TABLE IF NOT EXISTS lembretes_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'confirmacao',
  janela_min INTEGER,
  mensagem TEXT NOT NULL DEFAULT '',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_unico
  ON lembretes_fila(tenant_id, pedido_id, tipo, janela_min);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  titulo TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'manual',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'agendada',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS mensagem_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem_id INTEGER NOT NULL REFERENCES mensagens_agendadas(id) ON DELETE CASCADE,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_tenant ON mensagem_envios(tenant_id, mensagem_id);

CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  carencia_ate TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  pontos_extras INTEGER NOT NULL DEFAULT 0,
  ciclo TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);
CREATE TABLE IF NOT EXISTS uso_registro (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  registro_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, mes, registro_id)
);

-- Endereços que uma loja deixou ao trocar (routes/auth.ts): ficam
-- reservados para sempre; a vitrine neles responde 404.
CREATE TABLE IF NOT EXISTS slugs_antigos (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Limite de tentativas (core/limite.ts): login por PIN e senha, cadastro e
-- pedido público. Migração: migrations/0002_seguranca.sql.
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);
