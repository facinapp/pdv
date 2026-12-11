export type ModuleId =
  | "hoje"
  | "vender"
  | "pedidos"
  | "produtos"
  | "clientes"
  | "caixa"
  | "vendas"
  | "lembretes"
  | "voltar"
  | "mensagens"
  | "ajustes"
  | "plano"
  | "numeros";

export type Screen =
  | { id: ModuleId }
  | { id: "pedido"; pedidoId: number }
  | { id: "produto"; produtoId: number }
  | { id: "produto-novo" }
  | { id: "cliente"; clienteId: number }
  | { id: "cliente-novo" }
  | { id: "venda"; vendaId: number }
  | { id: "mensagem"; mensagemId: number }
  | { id: "mensagem-nova" };

export type Go = (screen: Screen) => void;

export const MODULOS: { id: ModuleId; label: string }[] = [
  { id: "hoje", label: "Hoje" },
  { id: "vender", label: "Vender" },
  { id: "pedidos", label: "Pedidos" },
  { id: "produtos", label: "Produtos" },
  { id: "clientes", label: "Clientes" },
  { id: "caixa", label: "Caixa" },
  { id: "vendas", label: "Vendas" },
  { id: "lembretes", label: "Lembretes" },
  { id: "voltar", label: "Hora de voltar" },
  { id: "mensagens", label: "Mensagens" },
  { id: "numeros", label: "Números" },
  { id: "plano", label: "Plano" },
  { id: "ajustes", label: "Ajustes" },
];

export function moduleOf(screen: Screen): ModuleId {
  switch (screen.id) {
    case "pedido":
      return "pedidos";
    case "produto":
    case "produto-novo":
      return "produtos";
    case "cliente":
    case "cliente-novo":
      return "clientes";
    case "venda":
      return "vendas";
    case "mensagem":
    case "mensagem-nova":
      return "mensagens";
    default:
      return screen.id;
  }
}
