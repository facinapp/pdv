/** Entrada do dono: conta ou PIN, com a loja identificada. */
import { useState } from "preact/hooks";
import { api, mensagemErro, setToken } from "../api";

interface Props {
  hasPin: boolean;
  accessConfigured: boolean;
  shopName: string;
  aviso?: string;
  onDone: () => void;
}

type Modo = "conta" | "pin" | "cadastro" | "recuperar";

export function LoginView({ hasPin, accessConfigured, shopName, aviso, onDone }: Props) {
  const [modo, setModo] = useState<Modo>(hasPin ? "pin" : "conta");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeLoja, setNomeLoja] = useState(shopName);
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  async function entrarConta() {
    setErro("");
    setLoading(true);
    try {
      const res = await api<{ token: string; tenant: string }>("POST", "/api/auth/login", { email, senha });
      setToken(res.token, res.tenant);
      onDone();
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível entrar."));
    } finally {
      setLoading(false);
    }
  }

  async function criarConta() {
    setErro("");
    setLoading(true);
    try {
      const res = await api<{ token: string; tenant: string }>("POST", "/api/auth/cadastro", {
        email,
        senha,
        nome_loja: nomeLoja,
      });
      setToken(res.token, res.tenant);
      onDone();
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível criar a conta."));
    } finally {
      setLoading(false);
    }
  }

  async function entrarPin() {
    setErro("");
    setLoading(true);
    try {
      if (!hasPin) await api("POST", "/api/owner/setup", { pin });
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(res.token, res.tenant);
      onDone();
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível entrar."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div class="login">
      <div class="brand-bar" />
      <p class="marca">facin</p>
      <p class="produto-nome">Ponto de venda</p>
      {shopName ? <h1>{shopName}</h1> : null}
      {aviso ? <p class="banner banner-erro gap-top" role="alert">{aviso}</p> : null}

      {modo === "recuperar" ? (
        <section class="stack gap-top">
          <h2 style={{ margin: "8px 0 0", fontSize: "1.35rem" }}>Recuperar senha</h2>
          <p class="meta">
            A senha da conta não chega por e-mail nem por mensagem. Se este celular tem o PIN da loja, entre com ele. Se você lembra a senha, volte para a conta.
          </p>
          <button type="button" class="btn-primary" onClick={() => { setErro(""); setModo("pin"); }}>
            Entrar com o PIN
          </button>
          <button type="button" class="btn-secondary" onClick={() => { setErro(""); setModo("conta"); }}>
            Voltar para a conta
          </button>
        </section>
      ) : modo === "cadastro" ? (
        <section class="stack gap-top">
          <h2 style={{ margin: "8px 0 0", fontSize: "1.35rem" }}>Criar conta da loja</h2>
          <div>
            <label class="label">Nome da loja</label>
            <input class="field" value={nomeLoja} onInput={(e) => setNomeLoja((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label">E-mail</label>
            <input class="field" type="email" autoComplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label">Senha</label>
            <input class="field" type="password" autoComplete="new-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
            <p class="meta">Pelo menos 6 caracteres.</p>
          </div>
          {erro ? <p class="banner banner-erro" role="alert">{erro}</p> : null}
          <button type="button" class="btn-primary" disabled={loading} onClick={criarConta}>
            {loading ? "Criando…" : "Criar conta e entrar"}
          </button>
          <button type="button" class="linkish" onClick={() => { setErro(""); setModo("conta"); }}>
            Já tenho conta
          </button>
        </section>
      ) : (
        <>
          <div class="seg" role="tablist" aria-label="Como entrar">
            <button type="button" class="choice" role="tab" aria-selected={modo === "conta"} aria-pressed={modo === "conta"} onClick={() => { setErro(""); setModo("conta"); }}>
              Conta
            </button>
            <button type="button" class="choice" role="tab" aria-selected={modo === "pin"} aria-pressed={modo === "pin"} onClick={() => { setErro(""); setModo("pin"); }}>
              PIN
            </button>
          </div>

          {modo === "conta" ? (
            <section class="stack">
              <p class="meta">E-mail e senha de quem cuida da loja.</p>
              <div>
                <label class="label">E-mail</label>
                <input class="field" type="email" autoComplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
              </div>
              <div>
                <label class="label">Senha</label>
                <input class="field" type="password" autoComplete="current-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
              </div>
              {erro ? <p class="banner banner-erro" role="alert">{erro}</p> : null}
              <button type="button" class="btn-primary" disabled={loading || !email || !senha} onClick={entrarConta}>
                {loading ? "Entrando…" : "Entrar"}
              </button>
              <button type="button" class="linkish" onClick={() => { setErro(""); setModo("recuperar"); }}>
                Esqueci a senha
              </button>
              <button type="button" class="btn-secondary" onClick={() => { setErro(""); setModo("cadastro"); }}>
                Criar conta da loja
              </button>
            </section>
          ) : (
            <section class="stack">
              <p class="meta">
                {hasPin
                  ? "O PIN abre o painel desta loja neste celular."
                  : "De 4 a 8 dígitos. Só na primeira vez. Depois o PIN fecha a porta."}
              </p>
              <div>
                <label class="label">PIN</label>
                <input
                  class="field font-mono"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  value={pin}
                  onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
                />
              </div>
              {erro ? <p class="banner banner-erro" role="alert">{erro}</p> : null}
              <button type="button" class="btn-primary" disabled={loading || pin.length < 4} onClick={entrarPin}>
                {loading ? "Entrando…" : hasPin ? "Entrar com o PIN" : "Criar PIN e entrar"}
              </button>
              <button type="button" class="linkish" onClick={() => { setErro(""); setModo("recuperar"); }}>
                Esqueci a senha da conta
              </button>
            </section>
          )}

          {!hasPin && !accessConfigured ? (
            <button type="button" class="linkish" onClick={onDone}>Abrir a loja</button>
          ) : null}
        </>
      )}
    </div>
  );
}
