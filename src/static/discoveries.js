"use strict";
(function (root) {
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const labels = { tentative: "Possible discovery · Not confirmed", confirmed: "Confirmed by you", rejected: "Set aside by you" };
  const drafts = new Map();

  function cardHtml(item) {
    const id = escape(item.id);
    return `<article class="discovery-card" aria-labelledby="discovery-title-${id}">
      <h3 id="discovery-title-${id}">${labels[item.status] || "Not reviewed"}</h3><p>${escape(item.wording)}</p>
      <details><summary>Your words behind this suggestion</summary>${item.sources.map((source) => `<blockquote>${escape(source.quote)}</blockquote><a href="#brain-dump/${encodeURIComponent(source.conversation_id)}">Open original conversation</a>`).join("")}
      <p>Original suggestion: ${escape(item.statement)}</p></details>
      <div class="discovery-actions">${item.status !== "confirmed" ? '<button type="button" data-review="confirm">This feels right</button>' : ""}${item.status !== "rejected" ? '<button type="button" data-review="reject">This does not fit</button>' : ""}${item.status !== "tentative" ? '<button type="button" data-review="reopen">Mark as uncertain again</button>' : ""}</div>
      <details><summary>Change the wording</summary><label for="discovery-wording-${id}">How would you describe it?</label><textarea id="discovery-wording-${id}" maxlength="500">${escape(drafts.get(item.id) ?? item.wording)}</textarea><p>Edits are not saved until you choose Save wording and confirm. Keep this page open until then.</p><button type="button" data-review="correct">Save wording and confirm</button></details>
      <button type="button" data-review-history>See past decisions</button>
      ${item.history ? `<details open><summary>Recent decisions (${item.revision} total)</summary><ol>${item.history.map((event) => `<li>${escape(labels[event.status])}: ${escape(event.wording)}</li>`).join("")}</ol></details>` : ""}
      <p data-review-status role="status" aria-live="polite"></p><p data-review-error role="alert"></p>
    </article>`;
  }

  function panelHtml(records) {
    return `<section class="discoveries-panel" aria-label="Personal discoveries"><h2>Things you may be discovering</h2><p>These are possibilities, not facts about you. Keep writing whenever you like. Reviewing them is optional.</p>
      <div data-discovery-cards>${records.map((item) => `<div data-discovery="${escape(item.id)}">${cardHtml(item)}</div>`).join("") || "<p>No suggestions to review here yet.</p>"}</div><a href="#discoveries">Review all personal discoveries</a></section>`;
  }

  function bind(host, { records, request, isCurrent = () => host.isConnected }) {
    const current = () => host.isConnected && isCurrent();
    for (const item of records) {
      const container = host.querySelector(`[data-discovery="${item.id}"]`);
      if (!container) continue;
      let busy = false;
      const wire = () => {
        const input = container.querySelector(`#discovery-wording-${item.id}`);
        input?.addEventListener("input", () => drafts.set(item.id, input.value));
        for (const action of ["confirm", "reject", "correct", "reopen", "history"]) {
          const button = container.querySelector(action === "history" ? "[data-review-history]" : `[data-review="${action}"]`);
          button?.addEventListener("click", async () => {
            if (busy || !current()) return;
            busy = true; button.disabled = true;
            const revision = item.revision;
            const draft = container.querySelector(`#discovery-wording-${item.id}`)?.value;
            if (draft !== undefined && draft !== item.wording) drafts.set(item.id, draft);
            const payload = { revision, action };
            if (action === "correct") payload.wording = container.querySelector(`#discovery-wording-${item.id}`).value;
            try {
              const updated = await request(`/api/brain-dump/discoveries/${encodeURIComponent(item.id)}${action === "history" ? "" : "/review"}`,
                action === "history" ? {} : { method: "POST", body: JSON.stringify(payload) });
              if (!current() || updated.id !== item.id || updated.revision < item.revision) return;
              Object.assign(item, updated);
              if (action === "correct" && drafts.get(item.id) === payload.wording) drafts.delete(item.id);
              container.innerHTML = cardHtml(item); wire();
              container.querySelector("[data-review-status]").textContent = action === "history" ? "Your recent decisions are shown." : "Your decision is saved. You can change it later.";
              container.querySelector("h3")?.setAttribute("tabindex", "-1");
              container.querySelector("h3")?.focus();
            } catch (error) {
              if (current()) {
                container.querySelector("[data-review-error]").textContent = `${error.message} Your wording is still here. Use See past decisions to reload the latest decision before trying again.`;
              }
            } finally { busy = false; if (current()) button.disabled = false; }
          });
        }
      };
      wire();
    }
  }

  async function mountList(host, { request, isCurrent = () => host.isConnected }) {
    let offset = 0, version = 0;
    const load = async () => {
      const current = ++version;
      try {
        const result = await request(`/api/brain-dump/discoveries?limit=20&offset=${offset}`);
        if (!isCurrent() || current !== version) return;
        host.innerHTML = `<h1>Personal discoveries</h1>${panelHtml(result.discoveries)}<p>${result.total} saved suggestion${result.total === 1 ? "" : "s"} · Confirmed discoveries keep their label here.</p><button type="button" data-discovery-prev ${offset === 0 ? "disabled" : ""}>Previous</button><button type="button" data-discovery-next ${offset + 20 >= result.total ? "disabled" : ""}>Next</button><p data-discovery-list-error role="alert"></p>`;
        bind(host, { records: result.discoveries, request, isCurrent });
        host.querySelector("[data-discovery-prev]").addEventListener("click", () => { if (offset > 0) { offset -= 20; return load(); } });
        host.querySelector("[data-discovery-next]").addEventListener("click", () => { if (offset + 20 < result.total) { offset += 20; return load(); } });
      } catch (error) {
        if (isCurrent() && current === version) host.innerHTML = `<h1>Personal discoveries</h1><p role="alert">${escape(error.message)}</p><p>Your saved conversations and discoveries have not changed.</p><button type="button" data-discovery-retry>Try again</button>`;
        host.querySelector("[data-discovery-retry]")?.addEventListener("click", load);
      }
    };
    return load();
  }

  const api = { cardHtml, panelHtml, bind, mountList };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ACCDiscoveries = api;
})(typeof window !== "undefined" ? window : globalThis);
