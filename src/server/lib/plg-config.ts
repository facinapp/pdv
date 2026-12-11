/**
 * Único lugar dos números do plano.
 * Preços são proposta, ainda sem cobrança.
 * O radar trava o catálogo: total de produtos ativos da loja,
 * entre 50 e 100. O valor abaixo é o teto configurado.
 */
export const PLG = {
  tetoProdutosGratis: 100,
  usuariosGratis: 1,
  usuariosPagosInclusos: 2,
  carenciaHoras: 72,
  propostaCentavos: {
    planoMensal: 2990,
    planoAnualPorMes: 2390,
    usuarioExtra: 990,
    pontoExtra: 1490,
  },
} as const;

export const MARCA_PUBLICA = "Pedido feito com o facin";
