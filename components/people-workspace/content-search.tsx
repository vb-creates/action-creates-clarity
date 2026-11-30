"use client";

import { useEffect, useState } from "react";
import { CommandPalette } from "./command-palette";

export function ContentSearch() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const editing = event.composedPath().some(node => node instanceof HTMLElement &&
        (node.isContentEditable || node.matches('input, textarea, select, [role="textbox"]')));
      if (!editing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <div className="content-local-search">
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        Search local records <kbd>Ctrl K</kbd>
      </button>
      {open && <div className="people-workspace search-overlay"><CommandPalette onClose={() => setOpen(false)} /></div>}
    </div>
  );
}
