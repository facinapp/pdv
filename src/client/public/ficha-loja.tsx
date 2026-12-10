/** Nome, telefone e endereço. Seção sem dado não aparece. Horário só se a loja tiver. */
export function FichaLoja({
  nome,
  whatsapp,
  endereco,
  horario,
}: {
  nome: string;
  whatsapp?: string;
  endereco?: string;
  horario?: string;
}) {
  const tel = (whatsapp ?? "").trim();
  const end = (endereco ?? "").trim();
  const hora = (horario ?? "").trim();
  return (
    <header class="ficha">
      <p class="marca">facin</p>
      {nome ? <h1>{nome}</h1> : null}
      {tel ? (
        <p class="ficha-linha">
          <span class="kicker">Telefone</span>
          <a class="font-mono" href={`tel:${tel.replace(/\D/g, "")}`} style={{ color: "inherit", fontWeight: 650 }}>{tel}</a>
        </p>
      ) : null}
      {end ? (
        <p class="ficha-linha">
          <span class="kicker">Endereço</span>
          <span>{end}</span>
        </p>
      ) : null}
      {hora ? (
        <p class="ficha-linha">
          <span class="kicker">Horário</span>
          <span>{hora}</span>
        </p>
      ) : null}
    </header>
  );
}
