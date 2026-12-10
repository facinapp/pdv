import { useEffect, useState } from "preact/hooks";
import { mensagemErro } from "../api";

export function useAsync<T>(key: string, loader: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);
  const [gen, setGen] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErro("");
    loader()
      .then((value) => {
        if (!live) return;
        setData(value);
        setLoading(false);
      })
      .catch((e) => {
        if (!live) return;
        setData(null);
        setErro(mensagemErro(e));
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [key, gen]);

  return {
    data,
    erro,
    loading,
    reload: () => setGen((n) => n + 1),
    setData,
  };
}
