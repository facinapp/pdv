/** Landing do PDV — abertura do segmento + entrada do painel. */
import { useEffect, useState } from "preact/hooks";
import { api, type Produto } from "../api";
import { formatBRL } from "../../shared/format";

export function Landing() {
  const [nome, setNome] = useState("PDV Piloto");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((d) => setNome(d.nome || "PDV Piloto"))
      .catch(() => {});
    api<{ produtos: Produto[] }>("GET", "/api/public/produtos")
      .then((d) => setProdutos(d.produtos.slice(0, 6)))
      .catch((e) => setErro(e.message));
  }, []);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px", minHeight: "100dvh" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 32, color: "#12663D", letterSpacing: "-0.02em" }}>facin.app</p>
        <h1 style={{ margin: "16px 0 8px", fontSize: 24, lineHeight: 1.25, letterSpacing: "-0.02em", fontWeight: 600 }}>
          Vendas e caixa no celular
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 16 }}>
          pdv.facin.app é a plataforma de vendas e caixa para bares, lanchonetes e pequeno varejo.
        </p>
      </header>

      <a href="/painel" class="btn-primary" style={{ textDecoration: "none", margin: "24px 0" }}>
        Abrir o painel
      </a>

      <p style={{ margin: "0 0 24px", color: "#57534C", fontSize: 14 }}>
        Começa grátis, sem cartão. Simples, barato e no celular.
      </p>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <h2 style={{ fontSize: 19, margin: "8px 0 12px", fontWeight: 600 }}>Do cardápio de exemplo</h2>
      {produtos.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 16 }}>{p.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{p.category}</p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap", fontSize: 16 }}>
              {formatBRL(p.price)}
            </p>
          </div>
        </div>
      ))}

      <p style={{ margin: "20px 0 0", color: "#57534C", fontSize: 14 }}>
        Cada loja tem o próprio link: <span class="font-mono">/p/{nome.toLowerCase().replace(/\s+/g, "-") || "sua-loja"}</span>
      </p>

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 13 }}>
        <p style={{ margin: 0 }}>pdv.facin.app. Vendas e caixa para bares, lanchonetes e pequeno varejo.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
          {" · "}
          <a href="/painel" style={{ color: "#12663D" }}>Painel do dono</a>
        </p>
      </footer>
    </div>
  );
}
