import { ANGLES } from "@/lib/cadence";

export function AngleFields({ values }: { values: Record<string, string> }) {
  return (
    <div className="stack">
      {ANGLES.map(([key, label, prompt]) => (
        <label key={key} className="field">
          <span>{label}</span>
          <small>{prompt}</small>
          <textarea name={key} rows={3} defaultValue={values[key] || ""} aria-label={label} />
        </label>
      ))}
    </div>
  );
}
