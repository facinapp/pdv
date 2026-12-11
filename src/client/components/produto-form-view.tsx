import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type Produto } from "../api";
import { useAsync } from "./use-async";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

interface Props {
  produtoId?: number;
  onSaved: () => void;
  onPlano?: () => void;
}

interface Form {
  name: string;
  description: string;
  category: string;
  price: string;
  cost: string;
  stock: string;
  estoque_minimo: string;
  ativo: boolean;
}

const VAZIO: Form = {
  name: "", description: "", category: "", price: "", cost: "", stock: "", estoque_minimo: "5", ativo: true,
};

function doProduto(p: Produto): Form {
  return {
    name: p.name,
    description: p.description ?? "",
    category: p.category ?? "",
    price: String(p.price),
    cost: String(p.cost ?? 0),
    stock: String(p.stock),
    estoque_minimo: String(p.estoque_minimo),
    ativo: p.ativo === 1,
  };
}

export function ProdutoFormView({ produtoId, onSaved, onPlano }: Props) {
  const editando = typeof produtoId === "number";
  const { data, erro, loading, reload } = useAsync(editando ? `produto-form-${produtoId}` : "produto-form-novo", async () => {
    if (!editando) return null;
    const res = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
    return res.produtos.find((p) => p.id === produtoId) ?? null;
  });
  const [form, setForm] = useState<Form>(VAZIO);
  const [erroForm, setErroForm] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (data) setForm(doProduto(data));
  }, [data]);

  function set<K extends keyof Form>(key: K, value: Form[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function salvar() {
    setErroForm("");
    const price = Number(form.price.replace(",", "."));
    const body = {
      name: form.name.trim(),
      description: form.description.trim(),
      category: form.category.trim() || "geral",
      price,
      cost: Number(form.cost.replace(",", ".")) || 0,
      stock: Math.max(0, Math.floor(Number(form.stock) || 0)),
      estoque_minimo: Math.max(0, Math.floor(Number(form.estoque_minimo) || 0)),
      ativo: form.ativo,
    };
    if (body.name.length < 2) {
      setErroForm("Informe o nome do produto.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setErroForm("Preço inválido.");
      return;
    }
    setSalvando(true);
    try {
      if (editando) await api("PUT", `/api/owner/produtos/${produtoId}`, body);
      else await api("POST", "/api/owner/produtos", body);
      onSaved();
    } catch (e) {
      setErroForm(mensagemErro(e, "Não foi possível salvar o produto."));
    } finally {
      setSalvando(false);
    }
  }

  async function excluir() {
    if (!editando) return;
    setErroForm("");
    setSalvando(true);
    try {
      await api("DELETE", `/api/owner/produtos/${produtoId}`);
      onSaved();
    } catch (e) {
      setErroForm(mensagemErro(e, "Não foi possível tirar o produto."));
      setSalvando(false);
    }
  }

  if (editando && loading) return <Skeleton rows={4} />;
  if (editando && erro) return <ErrorState message={erro} onRetry={reload} />;
  if (editando && !loading && data === null) {
    return <ErrorState message="Produto não encontrado." onRetry={reload} />;
  }

  return (
    <section class="stack">
      <h1>{editando ? "Editar produto" : "Novo produto"}</h1>
      <div>
        <label class="label">Nome</label>
        <input class="field" value={form.name} onInput={(e) => set("name", (e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Descrição</label>
        <input class="field" value={form.description} onInput={(e) => set("description", (e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Categoria</label>
        <input class="field" value={form.category} placeholder="lanches, bebidas, porções" onInput={(e) => set("category", (e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Preço</label>
        <input class="field font-mono" inputMode="decimal" value={form.price} onInput={(e) => set("price", (e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Custo</label>
        <input class="field font-mono" inputMode="decimal" value={form.cost} onInput={(e) => set("cost", (e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Estoque</label>
        <input class="field font-mono" inputMode="numeric" value={form.stock} onInput={(e) => set("stock", (e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Avisar quando chegar a</label>
        <input class="field font-mono" inputMode="numeric" value={form.estoque_minimo} onInput={(e) => set("estoque_minimo", (e.target as HTMLInputElement).value)} />
      </div>
      <label class="check">
        <input type="checkbox" checked={form.ativo} onChange={(e) => set("ativo", (e.target as HTMLInputElement).checked)} />
        À venda no balcão e no cardápio
      </label>
      {erroForm ? <p class="banner banner-erro" role="alert">{erroForm}</p> : null}
      {erroForm && onPlano ? (
        <button type="button" class="btn-secondary" onClick={onPlano}>Ver o plano</button>
      ) : null}
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Salvar produto"}
      </button>
      {editando ? (
        <button type="button" class="btn-secondary" disabled={salvando} onClick={excluir}>
          Tirar do catálogo
        </button>
      ) : null}
    </section>
  );
}
