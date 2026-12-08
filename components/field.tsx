export function Field({
  label,
  name,
  defaultValue,
  hint,
  rows,
  type = "text",
  required,
  placeholder,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  hint?: string;
  rows?: number;
  type?: string;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {rows ? (
        <textarea name={name} defaultValue={defaultValue} rows={rows} required={required} placeholder={placeholder} />
      ) : (
        <input name={name} type={type} defaultValue={defaultValue} required={required} placeholder={placeholder} />
      )}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}
