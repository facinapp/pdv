/** Página da loja: nome, cardápio e contato reais. Sem dado, a seção some. */
import { useEffect, useState } from "preact/hooks";
import { mensagemErro, publicGet, type LojaPublica, type Produto } from "../api";
import { formatBRL } from "../../shared/format";
import { FichaLoja } from "./ficha-loja";
import { MarcaFacin } from "../components/marca-facin";
import { ErrorState } from "../components/ui/error-state";
import { Skeleton } from "../components/ui/skeleton";

export function Landing() {
  const [loja, setLoja] = useState<LojaPublica | null>(null);
  const [produtos, setProdutos] = useState<Produto[] | null>(null);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErro("");
    Promise.all([
      publicGet<LojaPublica>("/api/public/loja"),
      publicGet<{ produtos: Produto[] }>("/api/public/produtos"),
    ])
      .then(([l, p]) => {
        if (!live) return;
        setLoja(l);
        setProdutos(p.produtos ?? []);
        setLoading(false);
      })
      .catch((e) => {
        if (!live) return;
        setErro(mensagemErro(e, "Não foi possível abrir a loja."));
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [tentativa]);

  const slug = loja?.tenant || "default";

  return (
    <div class="shell">
      <main class="page">
        {loading ? <Skeleton rows={4} /> : null}
        {!loading && erro ? <ErrorState message={erro} onRetry={() => setTentativa((n) => n + 1)} /> : null}
        {!loading && !erro && loja ? (
          <>
            <FichaLoja nome={loja.nome} whatsapp={loja.whatsapp} endereco={loja.endereco} />
            <a href="/painel" class="btn-primary gap-top" style={{ textDecoration: "none" }}>Abrir o painel</a>
            {(produtos ?? []).length > 0 ? (
              <section style={{ marginTop: 28 }}>
                <h2 style={{ fontSize: "1.15rem", margin: "0 0 12px" }}>Cardápio</h2>
                {(produtos ?? []).map((p) => (
                  <div key={p.id} class="card" style={{ marginBottom: 10 }}>
                    <div class="entre">
                      <div>
                        <p style={{ margin: 0, fontWeight: 650 }}>{p.name}</p>
                        {p.description ? <p class="meta">{p.description}</p> : null}
                      </div>
                      <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.price)}</p>
                    </div>
                  </div>
                ))}
                <a href={`/p/${slug}`} class="btn-secondary gap-top" style={{ textDecoration: "none" }}>Fazer um pedido</a>
              </section>
            ) : null}
            {loja.fiscal ? <p class="meta" style={{ marginTop: 20 }}>{loja.fiscal}</p> : null}
            <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid var(--color-border-hairline)", color: "var(--color-text-muted)", fontSize: 13 }}>
              <a href="/privacidade" style={{ color: "var(--color-brand)" }}>Política de Privacidade</a>
              <MarcaFacin mostrar={loja.mostrarMarca !== false} texto={loja.marca} />
            </footer>
          </>
        ) : null}
      </main>
    </div>
  );
}
