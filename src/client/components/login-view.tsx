/** Tela de PIN do dono — criar na primeira entrada ou entrar. */
import { useState } from "preact/hooks";
import { api, setToken } from "../api";

interface Props {
  hasPin: boolean;
  onDone: () => void;
}

export function LoginView({ hasPin, onDone }: Props) {
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit() {
    setErro("");
    setLoading(true);
    try {
      if (!hasPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(res.token, res.tenant);
      onDone();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível entrar.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
      <p style={{ margin: "24px 0 0", fontWeight: 700, fontSize: 32, color: "#12663D" }}>facin.app</p>
      <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>
        {hasPin ? "Digite o PIN" : "Crie o PIN do painel"}
      </h1>
      <p style={{ color: "#4A4640", marginBottom: 24 }}>
        {hasPin
          ? "O PIN abre o painel desta loja neste celular."
          : "De 4 a 8 dígitos. Só a primeira vez. Depois o PIN fecha a porta."}
      </p>
      <label class="label">PIN</label>
      <input
        class="field font-mono"
        type="password"
        inputMode="numeric"
        maxLength={8}
        value={pin}
        onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
      />
      {erro && <p style={{ color: "#8B1D1D", marginTop: 12 }}>{erro}</p>}
      <button class="btn-primary" style={{ marginTop: 20 }} disabled={loading || pin.length < 4} onClick={submit}>
        {loading ? "Aguarde…" : hasPin ? "Entrar" : "Criar PIN e entrar"}
      </button>
    </div>
  );
}
