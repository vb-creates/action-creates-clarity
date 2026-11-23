"use client";

import { useEffect, useRef, type ReactNode } from "react";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
function fields(form: HTMLFormElement): Field[] {
  return Array.from(form.querySelectorAll<Field>('select[name], textarea[name], input[name]'))
    .filter(el => el.name !== "draft" && el.type !== "hidden");
}

export function WriteForm({ children, action }: { children: ReactNode; action: (form: FormData) => Promise<void> }) {
  const ref = useRef<HTMLFormElement>(null);
  const storageKey = "acc.write.fields:main";
  useEffect(() => {
    const form = ref.current;
    if (!form) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "{}");
      for (const field of fields(form)) {
        const value = saved[field.name];
        if (typeof value !== "string") continue;
        if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = value === "on";
        else if (field instanceof HTMLInputElement && field.type === "radio") field.checked = field.value === value;
        else field.value = value;
      }
    } catch { /* The form still supports explicit saves when browser storage is unavailable. */ }
  }, []);
  function keep() {
    if (!ref.current) return;
    const values: Record<string, string> = {};
    for (const field of fields(ref.current)) {
      if (field instanceof HTMLInputElement && field.type === "radio" && !field.checked) continue;
      values[field.name] = field instanceof HTMLInputElement && field.type === "checkbox" ? (field.checked ? "on" : "") : field.value;
    }
    try { sessionStorage.setItem(storageKey, JSON.stringify(values)); } catch { /* Explicit save is available. */ }
  }
  return <form ref={ref} action={action} className="split" onChange={keep}
    onSubmit={event => {
      const button = (event.nativeEvent as SubmitEvent).submitter;
      if (button?.getAttribute("value") === "discard") {
        sessionStorage.removeItem(storageKey);
        sessionStorage.removeItem("acc.write.buffer:main");
      }
    }}>{children}</form>;
}
