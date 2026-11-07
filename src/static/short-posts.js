"use strict";

(function (root) {
  const e = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let pending = 0;

  function sources(session) {
    const result = [{ kind: "raw_session", label: "Original thoughts", text: session.raw_brain_dump }];
    if (session.clarification?.status === "answered" && session.clarification.answer) result.push({ kind: "clarification", label: "Your clarification answer", text: session.clarification.answer });
    return result;
  }

  function draftKind(draft) {
    if ((draft.candidate_rationale || "").startsWith("Mock preview — scripted excerpt, NOT AI-written.")) return "mock";
    if (draft.origin === "source_excerpt") return "offline";
    return ["ai", "offline", "local_recovery"].includes(draft.candidate_mode) ? draft.candidate_mode : "unknown";
  }

  function kindLabel(kind) {
    return { mock: "Scripted demo · not AI writing", ai: "AI-generated draft", offline: "Local excerpt · not AI writing", local_recovery: "Local recovery · review before using", unknown: "Generation not recorded" }[kind] || "Generation not recorded";
  }

  function html(session) {
    return `<div class="voice-composer">
      <p data-short-availability class="voice-notice" role="status">Checking AI availability…</p>
      <form data-short-form class="voice-form">
      <label for="short-source">Material to write from</label><select id="short-source" data-short-source>${sources(session).map((s) => `<option value="${e(s.kind)}">${e(s.label)}</option>`).join("")}</select>
      <textarea id="short-material" data-short-material readonly rows="4" aria-label="Read and select source words"></textarea>
      <div class="voice-actions"><button type="button" class="secondary-button" data-short-select>Use selected words</button><button type="button" class="text-button" data-short-whole>Use whole source</button></div>
      <details class="voice-selection"><summary data-short-selection>No words selected yet</summary><label for="short-quote">Exact selected words</label><textarea id="short-quote" data-short-quote readonly rows="3"></textarea></details>
      <details class="voice-guidance"><summary>Writing guidance (optional)</summary><label for="short-guidance">How should this sound?</label><textarea id="short-guidance" data-short-guidance maxlength="2000" rows="3" placeholder="Keep my uncertainty. Use my everyday words."></textarea><p class="small-copy">For this request only. ACC does not learn from your edits or use a personal voice profile.</p></details>
      <label class="voice-consent"><input type="checkbox" data-short-permission><span>I authorize only these selected words and my guidance for this request. AI generation sends them to OpenAI.</span></label>
      <p class="small-copy">No other history, memory, BUILD or connected sources. Nothing publishes automatically.</p>
      <p data-short-error role="alert" class="error-box"></p><p data-short-status role="status" class="voice-status"></p>
      <button type="submit" class="primary-button" data-short-generate disabled>Generate 3–5 short posts</button>
      <details class="voice-retry"><summary>Retry or start again</summary><p class="small-copy">Retrying unchanged words checks the same saved result. A separate attempt needs permission again.</p><button type="button" class="text-button" data-short-new>Start a separate new attempt</button></details>
      </form>
      <div data-short-results class="voice-results"><p class="voice-empty">Your posts will appear here. Each one opens in its own editor to edit, save, reopen and copy.</p></div>
      <details data-short-developer class="voice-developer"><summary>Developer checks · scripted, not AI writing</summary><p>Scripted excerpts test the workflow only. They do not demonstrate your writing voice and never call an AI provider.</p><button type="button" class="secondary-button" data-short-mock disabled>Run scripted workflow check</button><p class="small-copy">Select material and grant permission above first. This action is available only in the isolated mock preview.</p><div data-short-mock-results></div></details>
    </div>`;
  }

  function presentation(batch) {
    const kind = batch.provider === "mock" ? "mock" : ["ai", "offline", "local_recovery"].includes(batch.provider) ? batch.provider : "unknown";
    if (batch.status === "failed") return { kind, title: "Couldn’t create posts", message: "No replacement drafts were saved. Your existing writing is safe. You can start a separate attempt." };
    if (batch.status === "insufficient") return { kind, title: "More source material needed", message: batch.notice || "There aren’t three distinct ideas to write from yet. Add more of your own experience." };
    if (batch.status === "unavailable") return { kind, title: "AI writing is unavailable", message: "No AI posts were created. You can still open and edit saved drafts." };
    if (batch.status === "pending") return { kind, title: "This request isn’t finished", message: "It may still be running or have been interrupted. Reopening never sends another AI request." };
    if (batch.status !== "complete") return { kind: "unknown", title: "Couldn’t read this result", message: "Your saved drafts are still available in Drafts & History." };
    return { kind, title: kind === "mock" ? "Scripted check · not AI writing" : kind === "ai" ? "Your short posts" : kindLabel(kind), message: kind === "mock" ? "These source excerpts are saved for workflow testing only." : "Review each post for accuracy and voice. Open any draft to edit, save or copy." };
  }

  function batchesHtml(batches) {
    return batches.map((batch) => {
      const view = presentation(batch);
      return `<section class="voice-review"><h3>${e(view.title)}</h3><p>${e(view.message)}</p>
        <div class="voice-posts">${(batch.status === "complete" ? batch.items || [] : []).map((item, i) => `<article class="voice-post"><div class="voice-post-meta"><span>Post ${i + 1}</span><span>Saved · revision ${e(item.revision)}</span></div><p class="voice-post-text">${e(item.text)}</p><p class="small-copy">${e(kindLabel(view.kind))}</p><a class="secondary-button" href="#posts/draft/${e(item.draft_id)}">Edit, save or copy ↗</a></article>`).join("")}</div>
        <details class="voice-provenance"><summary>Source &amp; generation</summary><p>${e(kindLabel(view.kind))}${view.kind === "ai" ? ` · OpenAI · ${e(batch.model || "Model not recorded")}` : ""}</p><a href="${batch.source.type === "brain_dump_conversation" ? `#posts/brain-dump/${e(batch.source.conversation_id)}` : `#session/${e(batch.source.session_id)}`}">Open original source</a><blockquote>${e(batch.source.quote)}</blockquote><p>Writing guidance: ${e(batch.guidance || "None")}</p></details></section>`;
    }).join("");
  }

  async function fingerprint(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function mount({ host, session, request, storage = root.localStorage, identify = () => root.crypto.randomUUID(), digest = fingerprint, onSaved }) {
    const controls = new Map(["availability", "form", "source", "material", "select", "whole", "quote", "selection", "guidance", "permission", "error", "status", "generate", "new", "results", "developer", "mock", "mock-results"].map((name) => [name, host.querySelector(`[data-short-${name}]`)]));
    const q = (name) => controls.get(name);
    let selected = sources(session)[0], quote = "", busy = false, provider = "offline", available = false;
    const key = `acc-short-post-request-v1:${session.id}`;
    q("material").value = selected.text.replace(/\r\n?/g, "\n");
    const payloadFor = () => ({ source: { type: "daily_session", session_id: session.id, kind: selected.kind, quote }, guidance: q("guidance").value, allow_external: true });
    const update = () => {
      const permitted = !!quote.trim() && Array.from(quote).length <= 12000 && q("permission").checked;
      q("generate").disabled = busy || !available || provider !== "ai" || !permitted;
      q("mock").disabled = busy || !available || provider !== "mock" || !permitted;
      for (const name of ["source", "select", "whole", "permission", "new"]) q(name).disabled = busy;
      q("guidance").readOnly = busy;
    };
    const show = (batch) => {
      const view = presentation(batch);
      if (view.kind === "mock") {
        q("mock-results").innerHTML = batchesHtml([batch]);
        q("developer").hidden = false; q("developer").open = true;
        q("status").textContent = "Scripted check finished. Its results are in Developer checks; no AI writing was generated.";
      } else {
        q("results").innerHTML = batchesHtml([batch]);
        q("status").textContent = view.title;
      }
    };
    const choose = (text) => {
      if (busy) return;
      quote = text; q("quote").value = text; q("permission").checked = false;
      q("selection").textContent = quote ? `${Array.from(quote).length.toLocaleString()} characters selected · review exact words` : "No words selected yet";
      q("error").textContent = Array.from(quote).length > 12000 ? "Select up to 12,000 characters." : "";
      update();
    };
    q("source").addEventListener("change", () => {
      if (busy) return;
      selected = sources(session).find((s) => s.kind === q("source").value);
      q("material").value = selected.text.replace(/\r\n?/g, "\n"); choose("");
    });
    q("select").addEventListener("click", () => choose(root.ACCPosts.sourceSlice(selected.text, q("material").selectionStart, q("material").selectionEnd)));
    q("whole").addEventListener("click", () => choose(selected.text));
    q("guidance").addEventListener("input", () => { q("permission").checked = false; update(); });
    q("permission").addEventListener("change", update);
    q("new").addEventListener("click", async () => {
      if (busy) return;
      busy = true; q("permission").checked = false; update();
      try {
        const hash = await digest(payloadFor());
        storage.removeItem(key + ":" + hash);
        q("status").textContent = "Ready for a separate attempt. Review your selection and grant permission again.";
      } catch { q("error").textContent = "Browser storage is unavailable. Generation is paused to keep retries safe."; }
      finally { busy = false; update(); }
    });
    const generate = async (scripted = false) => {
      if (busy || !available || provider !== (scripted ? "mock" : "ai") || !quote.trim() || !q("permission").checked || Array.from(quote).length > 12000) return;
      busy = true; pending += 1; update();
      q("error").textContent = ""; q("status").textContent = scripted ? "Checking the scripted workflow…" : "Writing from your selected words…";
      const payload = payloadFor();
      try {
        const hash = await digest(payload);
        const cached = JSON.parse(storage.getItem(key + ":" + hash) || "null");
        payload.request_id = cached?.hash === hash ? cached.id : identify();
        storage.setItem(key + ":" + hash, JSON.stringify({ id: payload.request_id, hash }));
        const batch = await request("/api/writing-generation", { method: "POST", body: JSON.stringify(payload) });
        show(batch);
        if (batch.status === "complete" && onSaved) {
          try { await onSaved(); }
          catch { q("error").textContent = "Drafts saved. Refresh Drafts & History to update its list."; }
        }
      } catch (error) {
        q("error").textContent = `${error.message} Retry unchanged selections to check the same saved request. Nothing is retried automatically.`;
        q("status").textContent = "Couldn’t confirm a result. Your saved writing is safe.";
      } finally { busy = false; pending -= 1; update(); }
    };
    q("form").addEventListener("submit", (event) => { event.preventDefault(); return generate(); });
    q("mock").addEventListener("click", () => generate(true));
    update();
    const ready = request(`/api/sessions/${encodeURIComponent(session.id)}/writing-generations`).then((data) => {
      available = data.availability.available;
      provider = data.availability.provider;
      q("developer").hidden = provider !== "mock" && !data.batches.some((b) => b.provider === "mock");
      q("availability").textContent = provider === "ai" && available
        ? "AI writing is available. Only your selected words and guidance will be sent after permission."
        : "AI writing is off in this preview. Review the source and permission flow, or open saved drafts. No text leaves this app.";
      const real = data.batches.filter((batch) => batch.provider !== "mock");
      const scripted = data.batches.filter((batch) => batch.provider === "mock");
      q("results").innerHTML = real.length ? batchesHtml(real.slice(0, 1)) : '<p class="voice-empty">Your AI posts will appear here after an authorized request. Older drafts are in Drafts & History.</p>';
      q("mock-results").innerHTML = batchesHtml(scripted.slice(0, 1));
      update();
    }).catch(() => { q("availability").textContent = "Couldn’t check AI availability. Your saved drafts are still in Drafts & History."; });
    return { ready, pending: () => busy };
  }

  function mountProvenance({ host, draft, request }) {
    const target = host.querySelector("[data-writing-generation-info]");
    if (!target) return Promise.resolve();
    if (draft.source_type === "brain_dump_collection") {
      return request(`/api/newsletter/${encodeURIComponent(draft.batch_id)}`).then(batch => {
        if (target.isConnected) target.innerHTML = `<p>${e(batch.provider === "mock" ? "Offline scripted Newsletter · NOT AI writing" : "AI Newsletter · " + batch.model)}</p><p>Selected topic: ${e(batch.selected_topic?.title)}</p><p>Guidance used:</p><pre>${e(batch.guidance)}</pre>${root.ACCNewsletter?.outputHtml ? root.ACCNewsletter.outputHtml({...batch, items: []}) : ""}`;
      }).catch(() => { if (target.isConnected) target.textContent = "Batch details unavailable. Immutable multi-conversation source evidence remains below."; });
    }
    if (draft.source_type === "brain_dump_conversation") {
      return request(`/api/${draft.format === "long_post" ? "long-posts" : "writing-generation"}/${encodeURIComponent(draft.batch_id)}`).then((batch) => {
        if (target.isConnected) target.innerHTML = `<p>${e(batch.provider === "mock" ? "Offline scripted integration output · not AI writing" : `AI generation · ${batch.model}`)}</p>${batch.selected_topic ? `<p>Selected topic: ${e(batch.selected_topic.title)}</p>` : ""}<p>Guidance used:</p><pre>${e(batch.guidance)}</pre><p>Writing permission revision: ${e(batch.source.authorization_revision)}</p>${root.ACCNativeWriting?.evaluationHtml ? root.ACCNativeWriting.evaluationHtml(batch.evaluation) : ""}`;
      }).catch(() => { if (target.isConnected) target.textContent = "Batch details unavailable. The immutable source message evidence below is preserved."; });
    }
    if (!draft.candidate_id) return Promise.resolve();
    return Promise.resolve().then(() => request(`/api/sessions/${encodeURIComponent(draft.session_id)}/writing-generations`)).then((data) => {
      if (!target.isConnected) return;
      const batch = data.batches.find((b) => b.items.some((i) => i.candidate_id === draft.candidate_id));
      if (!batch) { target.textContent = "No separate model record is available for this original candidate."; return; }
      const kind = batch.provider === "mock" ? "mock" : draftKind(draft);
      target.innerHTML = `<p>${e(kindLabel(kind))}${kind === "ai" ? ` · OpenAI · ${e(batch.model || "Model not recorded")}` : ""}</p><p>Guidance used: ${e(batch.guidance || "None")}</p>`;
    }).catch(() => { if (target.isConnected) target.textContent = "Generation details are unavailable. The saved source and original candidate below are preserved."; });
  }

  const api = { html, mount, batchesHtml, sources, draftKind, kindLabel, presentation, mountProvenance, isPending: () => pending > 0 };
  root.ACCShortPosts = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
