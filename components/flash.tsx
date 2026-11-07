export function Flash({ error, ok }: { error?: string; ok?: string }) {
  if (error) return <p className="flash error" role="alert">{error}</p>;
  if (ok) return <p className="flash ok">{ok}</p>;
  return null;
}
