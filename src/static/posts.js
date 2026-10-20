"use strict";

(function (root) {
  const e = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const formatLabel = (format) => format === "x" ? "X post" : "Builder journal";
  let activeEditor = null;
  const displayText = (text) => text.replace(/\r\n?/g, "\n");
  const generationLabel = (mode) => ({ ai: "AI generated", offline: "Offline local generation", local_recovery: "Local length-safe recovery", unknown: "Generation mode unknown" })[mode] || "Generation mode unknown";

  function candidateMode(candidate) {
    if (["ai", "offline", "local_recovery"].includes(candidate.generation_mode)) return candidate.generation_mode;
    return (candidate.rationale || "").startsWith("Local length-safe fallback") ? "local_recovery" : "unknown";
  }

  function controlsFor(host, keys) {
    // Keep references to this render even if navigation replaces the main element during a request.
    const controls = new Map(keys.map((key) => {
      const selector = `[data-writing-${key}]`;
      return [selector, host.querySelector(selector)];
    }));
    return (selector) => controls.get(selector);
  }

  function sourceSlice(text, start, end) {
    // Textareas normalize CRLF/CR to LF. Map display offsets back to the original source.
    let raw = 0, displayed = 0, first = 0;
    while (raw < text.length && displayed < end) {
      if (displayed === start) first = raw;
      raw += text[raw] === "\r" && text[raw + 1] === "\n" ? 2 : 1;
      displayed += 1;
    }
    return start === end ? "" : text.slice(first, raw);
  }

  // Matches ACC's existing URL-aware weighted-X contract (not platform certification).
  function xLength(text) {
    return Array.from(text.replace(/https?:\/\/[^\s]+/g, "x".repeat(23))).reduce((sum, c) => {
      const n = c.codePointAt(0);
      return sum + (n <= 0x10ff || (n >= 0x2000 && n <= 0x200d) || (n >= 0x2010 && n <= 0x201f) || (n >= 0x2032 && n <= 0x2037) ? 1 : 2);
    }, 0);
  }

  function indexHtml(sessions) {
    return `<div class="intro"><h1>Your writing</h1><p>Choose a saved session to start or reopen writing. Originals stay intact. Publish manually.</p></div><div class="writing-list">${sessions.length ? sessions.map((s) => `<a class="writing-card writing-list-item" href="#posts/session/${e(s.id)}"><strong>${e(s.title)}</strong><span>${e(s.date)} · Open session writing ↗</span></a>`).join("") : '<p>Save a session in Today to begin.</p>'}</div>`;
  }

  function sourcesFor(session) {
    const sources = [{ key: "raw_session", label: "Your original thoughts", text: session.raw_brain_dump }];
    if (session.clarification?.status === "answered" && session.clarification.answer) sources.push({ key: "clarification", label: "Your clarification answer", text: session.clarification.answer });
    (session.posts || []).forEach((p, i) => sources.push({ key: p.id, label: `Existing candidate ${i + 1}`, text: p.text, candidate: p }));
    return sources;
  }

  function sessionHtml(session, drafts) {
    const sources = sourcesFor(session);
    return `<a class="back-link" href="#posts">← Writing sessions</a><div class="intro"><h1>Write from this session</h1><p>${e(session.title)} · ${e(session.date)} · <a href="#session/${e(session.id)}">Original session</a></p></div>
      <form data-writing-create class="writing-card writing-workspace">
        <h2>Start a separate draft</h2><p>Choose your own words or an existing candidate. Source text starts as a local excerpt; long material is shortened to fit the chosen format. Review and edit before publishing.</p>
        <label for="writing-source">Starting material</label><select id="writing-source" data-writing-source>${sources.map((s) => `<option value="${e(s.key)}">${e(s.label)}</option>`).join("")}</select>
        <label for="writing-material">Select words in this material</label><textarea id="writing-material" data-writing-material readonly rows="7">${e(sources[0].text)}</textarea>
        <div class="form-actions"><button type="button" class="secondary-button" data-writing-select>Use selected words</button><button type="button" class="text-button" data-writing-whole>Use entire source</button></div>
        <label for="writing-quote">Selected source (preserved with the draft)</label><textarea id="writing-quote" data-writing-quote readonly rows="3"></textarea>
        <p data-writing-origin class="small-copy">Select the material you want to use.</p>
        <label for="writing-format">Format</label><select id="writing-format" data-writing-format><option value="x">X post · 280 weighted characters</option><option value="builder_journal">Builder journal · 10,000 characters</option></select>
        <p data-writing-error class="error-box" role="alert"></p><button type="submit" class="primary-button" data-writing-start disabled>Create draft ↗</button>
      </form><section class="section"><h2>Saved writing · this session</h2><div class="writing-list">${drafts.length ? drafts.map((d) => `<a class="writing-card writing-list-item" href="#posts/draft/${e(d.id)}"><strong>${formatLabel(d.format)} · revision ${e(d.revision)}</strong><span>${e(d.text.slice(0, 150))}</span><small>Saved ${e(d.updated_at)}</small></a>`).join("") : '<p>No writing drafts saved yet.</p>'}</div></section>`;
  }

  function mountSession({ host, session, drafts, request, navigate }) {
    activeEditor = null;
    host.innerHTML = sessionHtml(session, drafts);
    const q = controlsFor(host, ["material", "quote", "start", "source", "select", "whole", "origin", "error", "create", "format"]);
    const sources = sourcesFor(session);
    let selected = sources[0];
    q("[data-writing-material]").value = displayText(selected.text);
    let quote = "";
    let busy = false;
    const setQuote = (text) => {
      quote = text;
      q("[data-writing-quote]").value = text;
      q("[data-writing-start]").disabled = !quote.trim() || busy;
    };
    q("[data-writing-source]").addEventListener("change", () => {
      selected = sources.find((s) => s.key === q("[data-writing-source]").value);
      q("[data-writing-material]").value = displayText(selected.text);
      const candidate = selected.candidate;
      setQuote(candidate ? candidate.source_quote : "");
      q("[data-writing-select]").disabled = !!candidate;
      q("[data-writing-whole]").disabled = !!candidate;
      q("[data-writing-origin]").textContent = candidate ? `Candidate copied separately. ${generationLabel(candidateMode(candidate))}. ${candidate.rationale || "No original rationale recorded."} Its original source quote is preserved.` : "Select the material you want to use.";
    });
    q("[data-writing-select]").addEventListener("click", () => {
      const material = q("[data-writing-material]");
      setQuote(sourceSlice(selected.text, material.selectionStart, material.selectionEnd));
      q("[data-writing-error]").textContent = quote.trim() ? "" : "Select some words in the material first.";
    });
    q("[data-writing-whole]").addEventListener("click", () => setQuote(selected.text));
    q("[data-writing-create]").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy || !quote.trim()) return;
      const data = { format: q("[data-writing-format]").value };
      if (selected.candidate) data.candidate_id = selected.key;
      else Object.assign(data, { source_kind: selected.key, source_quote: quote });
      busy = true;
      q("[data-writing-start]").disabled = true;
      q("[data-writing-error]").textContent = "";
      try {
        const draft = await request(`/api/sessions/${encodeURIComponent(session.id)}/writing`, { method: "POST", body: JSON.stringify(data) });
        navigate(`posts/draft/${draft.id}`);
      } catch (error) { q("[data-writing-error]").textContent = error.message; }
      finally { busy = false; q("[data-writing-start]").disabled = !quote.trim(); }
    });
  }

  function editorHtml(draft) {
    const origin = draft.origin === "candidate" ? `Started from an existing candidate. ${generationLabel(draft.candidate_mode)}. The candidate is retained separately.` : "Started from a local excerpt of your selected words. No AI generation was used.";
    return `<a class="back-link" href="#posts/session/${e(draft.session_id)}">← This session's writing</a><div class="intro"><h1>${formatLabel(draft.format)}</h1><p>Edit your own version. Save before copying or duplicating. Publish manually.</p></div>
      <div class="writing-card writing-workspace"><p data-writing-status role="status">Saved · revision ${e(draft.revision)}</p>
        <label for="writing-body">Draft text</label><textarea id="writing-body" data-writing-body rows="12">${e(draft.text)}</textarea><p data-writing-count class="small-copy"></p>
        <p data-writing-error class="error-box" role="alert"></p><p data-writing-feedback class="small-copy" role="status"></p><div class="form-actions writing-buttons"><button class="primary-button" data-writing-save disabled>Save draft</button><button class="secondary-button" data-writing-duplicate>Duplicate saved draft</button><button class="secondary-button" data-writing-copy>Copy saved draft</button></div>
        <button class="text-button" data-writing-reopen>Reopen saved text</button><p class="small-copy">Reopening replaces unsaved edits with the current saved version. Unsaved edits remain only on this page.</p>
        <div data-writing-copy-fallback hidden><label for="writing-saved-copy">Saved text for manual copying</label><textarea id="writing-saved-copy" data-writing-saved-copy readonly rows="8"></textarea></div>
      </div><details class="raw-log"><summary>Original source and provenance</summary><p>${e(origin)}</p><a href="#session/${e(draft.session_id)}">Open original session</a><p>Source: ${e(draft.source_kind)}</p><pre>${e(draft.source_quote)}</pre>${draft.candidate_text === null ? "" : `<h3>Original candidate</h3><pre>${e(draft.candidate_text)}</pre><h3>Original candidate rationale</h3><p>${e(draft.candidate_rationale || "No original rationale recorded.")}</p>`}${draft.duplicated_from ? `<p>Duplicated from <a href="#posts/draft/${e(draft.duplicated_from)}">saved draft</a>, revision ${e(draft.duplicated_revision)}.</p>` : ""}<p>Created ${e(draft.created_at)} · Saved ${e(draft.updated_at)}</p></details>`;
  }

  function mountEditor({ host, draft, request, navigate, clipboard }) {
    host.innerHTML = editorHtml(draft);
    const q = controlsFor(host, ["body", "count", "status", "save", "duplicate", "copy", "reopen", "error", "feedback", "copy-fallback", "saved-copy"]);
    let saved = { ...draft };
    let busy = false;
    let operation = "";
    let editVersion = 0;
    let duplicateToOpen = null;
    const body = q("[data-writing-body]");
    // Assign explicitly: HTML parsing strips an initial newline inside a textarea.
    body.value = displayText(saved.text);
    const dirty = () => body.value !== displayText(saved.text);
    const editorState = { dirty, pending: () => busy };
    activeEditor = editorState;
    function update() {
      const count = saved.format === "x" ? xLength(body.value) : Array.from(body.value).length;
      const limit = saved.format === "x" ? 280 : 10000;
      const physicalLength = Array.from(body.value).length;
      const invalid = !body.value.trim() || count > limit || physicalLength > 10000;
      q("[data-writing-count]").textContent = `${count.toLocaleString()} / ${limit.toLocaleString()} ${saved.format === "x" ? "weighted X characters" : "characters"}${physicalLength > 10000 ? " · text also exceeds 10,000 characters" : ""}`;
      body.readOnly = busy && (operation === "duplicate" || operation === "reopen");
      q("[data-writing-status]").textContent = body.readOnly ? `${operation === "duplicate" ? (duplicateToOpen ? "Opening saved duplicate" : "Duplicating saved draft") : "Reopening saved text"}… Editing is paused.` : dirty() ? `Unsaved edits · based on revision ${saved.revision}` : `Saved · revision ${saved.revision}`;
      q("[data-writing-save]").disabled = busy || !dirty() || invalid;
      q("[data-writing-duplicate]").disabled = busy || dirty();
      q("[data-writing-duplicate]").textContent = duplicateToOpen ? "Retry opening saved duplicate" : "Duplicate saved draft";
      q("[data-writing-copy]").disabled = busy || dirty();
      q("[data-writing-reopen]").disabled = busy;
    }
    body.addEventListener("input", () => {
      editVersion += 1;
      q("[data-writing-copy-fallback]").hidden = true;
      update();
    });
    const run = async (action, task) => {
      if (busy) return;
      busy = true;
      operation = action;
      q("[data-writing-error]").textContent = "";
      q("[data-writing-feedback]").textContent = "";
      update();
      try { await task(); }
      catch (error) { q("[data-writing-error]").textContent = error.message; }
      finally { busy = false; operation = ""; update(); }
    };
    q("[data-writing-save]").addEventListener("click", () => {
      if (!dirty()) return;
      return run("save", async () => {
        const submittedText = body.value;
        saved = await request(`/api/writing/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: JSON.stringify({ text: submittedText, revision: saved.revision }) });
        // Edits typed while saving stay unsaved; never replace the current textarea on save.
      });
    });
    q("[data-writing-reopen]").addEventListener("click", () => run("reopen", async () => {
      const startedAt = editVersion;
      const startedText = body.value;
      const current = await request(`/api/writing/${encodeURIComponent(saved.id)}`);
      if (editVersion !== startedAt || body.value !== startedText) {
        q("[data-writing-feedback]").textContent = "Your newer edits were kept. Saved text was not applied. Copy any edits you need before reopening again.";
        return;
      }
      saved = current;
      body.value = displayText(current.text);
      q("[data-writing-copy-fallback]").hidden = true;
    }));
    q("[data-writing-duplicate]").addEventListener("click", () => {
      if (dirty()) return;
      return run("duplicate", async () => {
        const startedAt = editVersion;
        const startedText = body.value;
        if (!duplicateToOpen) duplicateToOpen = await request(`/api/writing/${encodeURIComponent(saved.id)}/duplicate`, { method: "POST", body: JSON.stringify({ revision: saved.revision }) });
        const duplicate = duplicateToOpen;
        if (editVersion !== startedAt || body.value !== startedText) {
          q("[data-writing-feedback]").textContent = "Saved duplicate created. Your newer edits were kept here. Save them before opening the copy from this session's writing list.";
          return;
        }
        if (activeEditor !== editorState) return;
        update();
        try {
          // Keep the source editor protected through every router fetch, not just the POST.
          const opened = await navigate(`posts/draft/${duplicate.id}`, () => activeEditor === editorState && editVersion === startedAt && body.value === startedText);
          if (opened === false && activeEditor === editorState) {
            q("[data-writing-feedback]").textContent = "Saved duplicate created. Your newer edits were kept here. Save them before opening the copy from this session's writing list.";
          }
        } catch (error) {
          throw new Error(`The saved duplicate could not be opened. Your text is still here. Retry opening the saved duplicate. ${error.message}`);
        }
      });
    });
    q("[data-writing-copy]").addEventListener("click", () => {
      if (dirty()) return;
      return run("copy", async () => {
        const current = await request(`/api/writing/${encodeURIComponent(saved.id)}`);
        if (current.revision !== saved.revision) throw new Error("This draft changed elsewhere. Reopen the saved text before copying.");
        try {
          if (!clipboard?.writeText) throw new Error("Clipboard unavailable");
          await clipboard.writeText(current.text);
          q("[data-writing-feedback]").textContent = "Saved draft copied. Publish manually.";
        } catch {
          q("[data-writing-copy-fallback]").hidden = false;
          q("[data-writing-saved-copy]").value = current.text;
          q("[data-writing-saved-copy]").select();
          q("[data-writing-error]").textContent = "Clipboard unavailable. Copy the saved text below manually.";
        }
      });
    });
    update();
    return { dirty, saved: () => ({ ...saved }) };
  }

  const api = { indexHtml, sessionHtml, editorHtml, sourcesFor, sourceSlice, mountSession, mountEditor, xLength, hasUnsavedChanges: () => !!activeEditor?.dirty(), isPending: () => !!activeEditor?.pending(), release: () => { activeEditor = null; } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ACCPosts = api;
})(typeof window !== "undefined" ? window : globalThis);
