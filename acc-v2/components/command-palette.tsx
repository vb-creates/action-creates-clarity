"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

interface PaletteOption {
  id: string;
  label: string;
  hint: string;
  href: string;
}

interface PersonHit {
  id: number;
  handle: string;
  name: string;
  stage: string;
}

const COMMANDS: PaletteOption[] = [
  { id: "c-queue", label: "Go to Queue", hint: "G Q", href: "/" },
  { id: "c-discover", label: "Go to Discover", hint: "G D", href: "/discover" },
  { id: "c-people", label: "Go to People", hint: "G P", href: "/people" },
  { id: "c-board", label: "Open the pipeline board", hint: "", href: "/people?view=board" },
  { id: "c-write", label: "Go to Write", hint: "G W", href: "/write" },
  { id: "c-insights", label: "Go to Insights", hint: "G I", href: "/insights" },
  { id: "c-settings", label: "Go to Settings", hint: "G S", href: "/settings" },
  { id: "c-add", label: "Add a person from a post link", hint: "N", href: "/people?add=1" },
  { id: "c-bulk", label: "Paste many post links at once", hint: "", href: "/discover?bulk=1" },
  { id: "c-scan", label: "Scan X for new posts", hint: "", href: "/discover" },
];

function personOption(person: PersonHit): PaletteOption {
  return {
    id: `p-${person.id}`,
    label: person.name ? `${person.name}  @${person.handle}` : `@${person.handle}`,
    hint: person.stage,
    href: `/people/${person.id}`,
  };
}

/** ⌘K: search people by name, handle or note, and run commands. */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<PersonHit[]>([]);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setPeople([]);
      return;
    }
    const controller = new AbortController();
    fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : { people: [] }))
      .then((data: { people: PersonHit[] }) => setPeople(data.people))
      .catch(() => undefined);
    return () => controller.abort();
  }, [query]);

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const commands = COMMANDS.filter((command) => !q || command.label.toLowerCase().includes(q));
    return [...people.map(personOption), ...commands];
  }, [people, query]);

  useEffect(() => setSelected(0), [options.length]);

  function go(option: PaletteOption | undefined) {
    if (!option) return;
    onClose();
    router.push(option.href);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((index) => Math.min(index + 1, options.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(options[selected]);
    } else if (event.key === "Escape") {
      onClose();
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-label="Search" onClick={(event) => event.stopPropagation()}>
        <input
          autoFocus
          className="dialog-input"
          placeholder="Search people or type a command"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-options"
        />
        <div className="dialog-body" id="palette-options" role="listbox">
          {options.length === 0 && <p className="muted small option">Nothing found.</p>}
          {options.map((option, index) => (
            <div
              key={option.id}
              role="option"
              aria-selected={index === selected}
              className="option"
              onMouseEnter={() => setSelected(index)}
              onClick={() => go(option)}
            >
              <span className="grow truncate">{option.label}</span>
              {option.hint && <span className="muted tiny">{option.hint}</span>}
            </div>
          ))}
        </div>
        <div className="dialog-foot">
          <span>
            <span className="kbd">↑</span> <span className="kbd">↓</span> move
          </span>
          <span>
            <span className="kbd">Enter</span> open
          </span>
          <span>
            <span className="kbd">Esc</span> close
          </span>
        </div>
      </div>
    </div>
  );
}
