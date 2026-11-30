"use client";
import { isPeoplePath } from "@/lib/people-workspace/view";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
interface PaletteOption {
    id: string;
    label: string;
    hint: string;
    href: string;
}
interface PersonHit {
    href: string;
    label: string;
    hint: string;
}
const COMMANDS: PaletteOption[] = [
    { id: "content", label: "Content", hint: "G C", href: "/content" },
    { id: "queue", label: "Daily Queue", hint: "G Q", href: "/people?section=queue" },
    { id: "people", label: "Relationships", hint: "G P", href: "/people?section=relationships" },
    { id: "discover", label: "Discover", hint: "G D", href: "/people?section=discover" },
    { id: "insights", label: "Insights", hint: "G I", href: "/people?section=insights" },
    { id: "write", label: "Write", hint: "G W", href: "/content?tab=write" },
    { id: "settings", label: "Settings", hint: "G S", href: "/settings" },
];
function personOption(person: PersonHit): PaletteOption { return { id: person.hint + ":" + person.href + ":" + person.label, label: person.label, hint: person.hint, href: person.href }; }
/** ⌘K: search people by name, handle or note, and run commands. */
export function CommandPalette({ onClose }: {
    onClose: () => void;
}) {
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
        fetch(`/api/local-search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
            .then((response) => (response.ok ? response.json() : { people: [] }))
            .then((data: {
            people: PersonHit[];
        }) => setPeople(data.people))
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
        if (!option)
            return;
        onClose();
        if (isPeoplePath(window.location.pathname) !== isPeoplePath(option.href)) {
            window.location.assign(option.href);
        } else {
            router.push(option.href);
        }
    }
    function onKeyDown(event: React.KeyboardEvent) {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setSelected((index) => Math.min(index + 1, options.length - 1));
        }
        else if (event.key === "ArrowUp") {
            event.preventDefault();
            setSelected((index) => Math.max(index - 1, 0));
        }
        else if (event.key === "Enter") {
            event.preventDefault();
            go(options[selected]);
        }
        else if (event.key === "Escape") {
            onClose();
        }
    }
    return (<div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-label="Search" onClick={(event) => event.stopPropagation()}>
        <input autoFocus className="dialog-input" placeholder="Search people, Journal, ideas, drafts or articles" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onKeyDown} role="combobox" aria-expanded="true" aria-controls="palette-options"/>
        <div className="dialog-body" id="palette-options" role="listbox">
          {options.length === 0 && <p className="muted small option">Nothing found.</p>}
          {options.map((option, index) => (<div key={option.id} role="option" aria-selected={index === selected} className="option" onMouseEnter={() => setSelected(index)} onClick={() => go(option)}>
              <span className="grow truncate">{option.label}</span>
              {option.hint && <span className="muted tiny">{option.hint}</span>}
            </div>))}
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
    </div>);
}
