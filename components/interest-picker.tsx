"use client";

import { useMemo, useState } from "react";
import { onboardingAction } from "@/app/onboarding/actions";
import { NEIGHBOURHOODS } from "@/lib/onboarding";

export function InterestPicker({ selected }: { selected: string[] }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>(selected);
  const [custom, setCustom] = useState("");
  const visible = useMemo(
    () => NEIGHBOURHOODS.filter(([name]) => name.toLowerCase().includes(query.toLowerCase())),
    [query],
  );

  function toggle(name: string) {
    setPicked((current) => {
      if (current.includes(name)) return current.filter((item) => item !== name);
      if (current.length >= 3) return current;
      return [...current, name];
    });
  }

  function addCustom() {
    const name = custom.trim();
    if (!name || picked.includes(name) || picked.length >= 3) return;
    setPicked((current) => [...current, name]);
    setCustom("");
  }

  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={3} />
      {picked.map((name) => <input key={name} type="hidden" name="interests" value={name} />)}
      <p className="kicker">Your interests</p>
      <h1>What are you drawn to?</h1>
      <p className="lede">Up to three neighbourhoods. Not a permanent niche. {picked.length}/3</p>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search neighbourhoods" />
      <div className="pick-grid">
        {visible.map(([name, detail]) => (
          <button key={name} className={picked.includes(name) ? "pick on" : "pick"} type="button" onClick={() => toggle(name)}>
            <strong>{name}</strong>
            <span>{detail}</span>
          </button>
        ))}
      </div>
      <div className="actions">
        <input value={custom} onChange={(event) => setCustom(event.target.value)} placeholder="Add your own" aria-label="Add your own neighbourhood" />
        <button className="btn" type="button" onClick={addCustom}>Add</button>
      </div>
      <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
    </form>
  );
}
