export function Placeholder({ title, message }: { title: string; message: string }) {
  return (
    <section className="stack">
      <h1>{title}</h1>
      <p>{message}</p>
    </section>
  );
}
