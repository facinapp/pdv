/** Casca do painel: entrada e navegação entre os módulos da loja. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, mensagemErro, publicGet, setToken, type LojaPublica, type Resumo } from "./api";
import { LoginView } from "./components/login-view";
import { HojeView } from "./components/hoje-view";
import { VenderView } from "./components/vender-view";
import { PedidosView } from "./components/pedidos-view";
import { PedidoDetalheView } from "./components/pedido-detalhe-view";
import { ProdutosView } from "./components/produtos-view";
import { ProdutoFormView } from "./components/produto-form-view";
import { ClientesView } from "./components/clientes-view";
import { ClienteFormView } from "./components/cliente-form-view";
import { ClienteDetalheView } from "./components/cliente-detalhe-view";
import { CaixaView } from "./components/caixa-view";
import { VendasView } from "./components/vendas-view";
import { VendaDetalheView } from "./components/venda-detalhe-view";
import { LembretesView } from "./components/lembretes-view";
import { VoltarView } from "./components/voltar-view";
import { MensagensView } from "./components/mensagens-view";
import { MensagemFormView } from "./components/mensagem-form-view";
import { MensagemDetalheView } from "./components/mensagem-detalhe-view";
import { AjustesView } from "./components/ajustes-view";
import { PlanoView } from "./components/plano-view";
import { RelatoriosView } from "./components/relatorios-view";
import { Skeleton } from "./components/ui/skeleton";
import { MODULOS, moduleOf, type Go, type ModuleId, type Screen } from "./screens";

function lojaPath(): string {
  const tenant = getTenant();
  return tenant ? `/api/public/loja?tenant=${encodeURIComponent(tenant)}` : "/api/public/loja";
}

export function App() {
  const [ready, setReady] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [accessOn, setAccessOn] = useState(false);
  const [shopName, setShopName] = useState("");
  const [erroBoot, setErroBoot] = useState("");
  const [stack, setStack] = useState<Screen[]>([{ id: "hoje" }]);
  const screen = stack[stack.length - 1];

  async function boot() {
    setErroBoot("");
    try {
      const status = await api<{ hasPin: boolean; accessConfigured: boolean }>("GET", "/api/owner/status");
      setHasPin(status.hasPin);
      setAccessOn(status.accessConfigured);
      const loja = await publicGet<LojaPublica>(lojaPath()).catch(() => null);
      if (loja?.nome) setShopName(loja.nome);
      const resumo = await api<Resumo>("GET", "/api/owner/resumo");
      if (resumo.shopName) setShopName(resumo.shopName);
      setErroBoot("");
      setNeedsLogin(false);
    } catch (e) {
      const msg = mensagemErro(e);
      if (/login necessário/i.test(msg) || /entre de novo/i.test(msg)) {
        setErroBoot("");
        setNeedsLogin(true);
      } else {
        setErroBoot(msg);
        setNeedsLogin(true);
      }
    } finally {
      setReady(true);
    }
  }

  useEffect(() => {
    boot();
    const onAuth = () => setNeedsLogin(true);
    window.addEventListener("facin-auth", onAuth);
    return () => window.removeEventListener("facin-auth", onAuth);
  }, []);

  const go: Go = (next) => setStack((s) => [...s, next]);
  function goModule(id: ModuleId) {
    setStack([{ id }]);
  }
  function back() {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
  }
  function sair() {
    setToken(null);
    setStack([{ id: "hoje" }]);
    setNeedsLogin(true);
  }

  if (!ready) {
    return (
      <div class="shell">
        <main class="page"><Skeleton rows={4} /></main>
      </div>
    );
  }

  if (needsLogin) {
    return (
      <LoginView
        hasPin={hasPin}
        accessConfigured={accessOn}
        shopName={shopName}
        aviso={erroBoot}
        onDone={() => { setNeedsLogin(false); setReady(false); boot(); }}
      />
    );
  }

  const atual = moduleOf(screen);
  const emDetalhe = stack.length > 1;

  return (
    <div class="shell">
      <header class="topbar">
        <div class="topbar-id">
          <p class="marca">facin</p>
          {shopName ? <p class="loja">{shopName}</p> : null}
        </div>
        <nav class="nav-modulos" aria-label="Módulos da loja">
          {MODULOS.map((m) => (
            <button
              key={m.id}
              type="button"
              class="chip"
              aria-current={atual === m.id ? "page" : undefined}
              onClick={() => goModule(m.id)}
            >
              {m.label}
            </button>
          ))}
        </nav>
      </header>
      <main class="page">
        {emDetalhe ? <button type="button" class="back" onClick={back}>Voltar</button> : null}
        {screen.id === "hoje" ? <HojeView go={go} /> : null}
        {screen.id === "vender" ? <VenderView go={go} /> : null}
        {screen.id === "pedidos" ? <PedidosView go={go} /> : null}
        {screen.id === "pedido" ? <PedidoDetalheView pedidoId={screen.pedidoId} /> : null}
        {screen.id === "produtos" ? <ProdutosView go={go} /> : null}
        {screen.id === "produto-novo" ? <ProdutoFormView onSaved={back} onPlano={() => go({ id: "plano" })} /> : null}
        {screen.id === "produto" ? <ProdutoFormView produtoId={screen.produtoId} onSaved={back} onPlano={() => go({ id: "plano" })} /> : null}
        {screen.id === "clientes" ? <ClientesView go={go} /> : null}
        {screen.id === "cliente-novo" ? <ClienteFormView onSaved={back} /> : null}
        {screen.id === "cliente" ? <ClienteDetalheView clienteId={screen.clienteId} go={go} /> : null}
        {screen.id === "caixa" ? <CaixaView go={go} /> : null}
        {screen.id === "vendas" ? <VendasView go={go} /> : null}
        {screen.id === "venda" ? <VendaDetalheView vendaId={screen.vendaId} /> : null}
        {screen.id === "lembretes" ? <LembretesView go={go} /> : null}
        {screen.id === "voltar" ? <VoltarView go={go} /> : null}
        {screen.id === "mensagens" ? <MensagensView go={go} /> : null}
        {screen.id === "mensagem-nova" ? <MensagemFormView onSaved={back} /> : null}
        {screen.id === "mensagem" ? <MensagemDetalheView mensagemId={screen.mensagemId} onDeleted={back} /> : null}
        {screen.id === "numeros" ? <RelatoriosView go={go} /> : null}
        {screen.id === "plano" ? <PlanoView /> : null}
        {screen.id === "ajustes" ? <AjustesView onSair={sair} /> : null}
      </main>
    </div>
  );
}
