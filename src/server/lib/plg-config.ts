/**
 * Único lugar dos números do plano.
 * Preços são proposta, ainda sem cobrança.
 * O radar trocou a trava de vendas por produtos cadastrados no mês
 * e indicou um teto entre 50 e 100. O valor abaixo é o ponto configurado.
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
