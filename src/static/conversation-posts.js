"use strict";
(function (root) {
  const e = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let active = null;
  const pathFor = (id, format = "short") => (format === "long" ? "posts/long/" : "posts/brain-dump/") + encodeURIComponent(id);

  function formatReady(capabilities, format) {
    return !capabilities?.owner_routing || capabilities[format === "long" ? "long_storage" : "newsletter_storage"] === true;
  }
  function storageNotice(format) {
    const label = format === "long" ? "Long Post" : "Newsletter";
    return `<p role="status">${label} storage is not activated for this owner.</p><p>The existing writing flow is implemented, but this private store needs separately approved additive storage activation. Nothing was migrated or generated. Eligibility has not been checked.</p>`;
  }

  function catalogHtml(items, format = "short") {
    if (format === "long") items = items.filter(item => item.kind === "brain_dump_v2");
    return `<section class="voice-conversation-sources"><h3>From your saved Brain Dumps</h3><p>Pick up your latest conversation without retyping. Choosing a source does not grant writing or AI permission.</p>
      ${items.length ? items.map((item, index) => `<a class="writing-list-item" href="#${pathFor(item.id, format)}"><strong>${index === 0 ? "Most recently active · " : ""}${e(item.title)}</strong><span>${e(item.date)} · ${item.kind === "brain_dump_v2" ? "Brain Dump V2" : "Saved daily conversation"}</span></a>`).join("") : '<p>No saved Brain Dump conversations in this application database. Other databases are never scanned.</p>'}</section>`;
  }

  async function mountHome({ host, sessions, request, navigate, capabilities = null, isCurrent = () => true }) {
    const items = await request("/api/posts/brain-dumps");
    if (!isCurrent()) return;
    host.innerHTML = root.ACCPosts.workspaceHtml(catalogHtml(items) + `<details><summary>Other daily-session writing sources</summary>${root.ACCPosts.sourcePicker(sessions)}</details>`, null,
      formatReady(capabilities, "long") ? catalogHtml(items, "long") : storageNotice("long"),
      formatReady(capabilities, "newsletter") ? null : storageNotice("newsletter"));
    root.ACCPosts.bindSourcePicker(host, navigate);
    active = null;
  }

  function sourceHtml(source, preferences, catalog, format = "short", capabilities = null) {
    const allowed = source.permission.content_allowed && !source.needs_reauthorization;
    const owns = preferences.conversation_id === source.id;
    const text = owns && preferences.enabled ? preferences.text : source.temporary_voice?.guidance || "";
    const reviewed = allowed ? source.turns : (source.review?.turns || []);
    const reviewHash = allowed ? source.source_hash : source.review?.source_hash;
    const reviewHtml = reviewed.length ? '<details open><summary>Review user-authored source messages · ' + reviewed.length + '</summary>' +
      reviewed.map(turn => '<article class="voice-turn"><p class="small-copy">User · ' + e(turn.input_method) + ' · ' + e(turn.created_at) + ' · message ' + e(turn.sequence) +
        '</p><pre>' + e(turn.text) + '</pre><small>Source ID: ' + e(turn.id) + '</small></article>').join("") + '</details>' : '<p>No user-authored material is ready for review.</p>';
    const content = `<a href="#posts">← Choose another Brain Dump</a><h3>${e(source.title)}</h3>
      <p>Saved conversation · ${e(source.date)} · ${source.kind === "brain_dump_v2" ? `<a href="#brain-dump/${e(source.id)}">Open original native conversation</a>` : `<a href="#conversation/${e(source.id)}">Open original conversation</a>`}</p>
      <p>Remembering this conversation is separate from using it for POSTS. No messages are edited or copied into a new history.</p>
      ${reviewHtml}
      <p>These are this conversation's user messages only. Review them before permitting POSTS use. Next choose whole messages or exact excerpts; no generation happens automatically.</p>
      <label class="voice-consent"><input type="checkbox" data-cvoice-content${allowed ? " checked" : ""}><span>Allow this saved conversation's current user messages as POSTS content.</span></label>
      <button type="button" data-cvoice-permission class="secondary-button"${!allowed && source.kind === "brain_dump_v2" && !reviewHash ? " disabled" : ""}>${allowed ? "Update writing permission" : "Apply writing permission"}</button>
      ${source.needs_reauthorization ? '<p class="notice">User messages changed since permission was granted. Review and allow the updated conversation again.</p>' : ""}
      <div data-cvoice-message role="status"></div>
      ${allowed ? `      <details class="voice-guidance" open><summary>Writing voice from this conversation</summary><p>${e(source.temporary_voice.notice)}</p><pre>${e(source.temporary_voice.guidance)}</pre>
      <p>These are language observations, not verified facts or a personality diagnosis. Assistant wording is excluded. Nothing learns from your drafts automatically.</p></details>
      <details><summary>Review or correct reusable writing preferences</summary><p>Optional. Only the text you review and approve here is saved for future style reuse. Original conversation retention, POSTS content permission and external AI permission remain separate.</p>
      ${preferences.enabled && !owns ? `<p>Preferences are already saved from <a href="#${pathFor(preferences.conversation_id)}">another authorized conversation</a>. The text below starts from this selected source; saving replaces the previous approved preferences.</p>` : ""}
      <label for="conversation-voice-text">Reviewed written-style preferences</label><textarea id="conversation-voice-text" data-cvoice-text maxlength="4000" rows="9">${e(text)}</textarea>
      <label class="voice-consent"><input type="checkbox" data-cvoice-reuse><span>I approve this reviewed text for ongoing writing-style personalization across sessions.</span></label>
      <button type="button" class="secondary-button" data-cvoice-save>Save approved preferences</button></details>` : '<p>Source review grants no POSTS permission. Voice observations remain unavailable until you explicitly allow this source.</p>'}
      <details><summary>Saved style preferences</summary><p>${preferences.enabled ? (preferences.usable ? "Approved for reuse; not sent to any provider." : "Inactive: source permission or source messages changed. Review again.") : "No reusable writing preferences enabled."}</p>${preferences.enabled ? `<pre>${e(preferences.text)}</pre>` : ""}<button type="button" data-cvoice-reset class="text-button">Reset reusable preferences</button></details>
      <p class="voice-notice">${e(source.notice)}</p>${format === "long" && !formatReady(capabilities, "long") ? storageNotice("long") : allowed && source.generation_enabled ? '<div data-native-writing-host></div>' : source.generation_enabled ? '<p>Allow this source to select words and review a generation request.</p>' : '<button type="button" disabled>Generate from this Brain Dump · integration pending</button>'}
      <p>Source and style permissions alone never grant external transmission. Each generation request needs its own explicit consent.</p>
      <details><summary>Other saved Brain Dumps</summary>${catalogHtml(catalog, format)}</details>`;
    const other = `<p>Use this same saved source for <a href="#${pathFor(source.id, format === "long" ? "short" : "long")}">${format === "long" ? "Short Posts" : "Long Post"} ↗</a>.</p>`;
    return root.ACCPosts.workspaceHtml(format === "long" ? other : content + other, null,
      format === "long" ? content : formatReady(capabilities, "long") ? other : storageNotice("long"),
      formatReady(capabilities, "newsletter") ? null : storageNotice("newsletter"));
  }

  async function mountSource({ host, id, request, format = "short", capabilities = null, isCurrent = () => true }) {
    const url = "/api/posts/brain-dumps/" + encodeURIComponent(id);
    let [source, preferences, catalog] = await Promise.all([request(url), request("/api/posts/voice-preferences"), request("/api/posts/brain-dumps")]);
    async function reviewSource() {
      if (source.kind !== "brain_dump_v2" || (source.permission.content_allowed && !source.needs_reauthorization)) return;
      // Reuse the selected owner's native-read route, without weakening POSTS reads.
      const original = await request("/api/brain-dump/threads/" + encodeURIComponent(id));
      if (original.id !== id || original.brain_dump?.version !== 2 || !original.posts_source_review?.source_hash)
        throw new Error("This source needs the updated guarded native reader before permission can be granted.");
      source.review = {source_hash:original.posts_source_review.source_hash,
        turns:original.turns.filter(turn => turn.speaker === "user" && ["text","voice"].includes(turn.input_method))};
    }
    await reviewSource();
    if (!isCurrent()) return;
    function render() {
      if (!isCurrent()) return;
      host.innerHTML = sourceHtml(source, preferences, catalog, format, capabilities);
      const q = (name) => host.querySelector("[data-cvoice-" + name + "]");
      const controls = ["content", "permission", "text", "reuse", "save", "reset"].map(q).filter(Boolean);
      const nativeHost = host.querySelector("[data-native-writing-host]");
      const composer = format === "long" ? root.ACCLongPosts : root.ACCNativeWriting;
      const native = nativeHost && composer ? composer.mount({ host: nativeHost, source, preferences, request }) : null;
      let busy = false, leaving = false, baseline = q("text")?.value || "";
      active = { path: pathFor(id, format), dirty: () => (!!q("text") && q("text").value !== baseline) || !!native?.dirty(), pending: () => busy || !!native?.pending(), lock: () => { leaving = true; controls.forEach((control) => { control.disabled = true; }); native?.lock(); } };
      const run = async (work) => {
        if (busy) return;
        busy = true;
        controls.forEach((control) => { control.disabled = true; });
        try {
          await work();
          if (isCurrent()) {
            render();
            host.querySelector("[data-cvoice-message]").textContent = "Writing settings saved locally. Nothing was sent externally.";
          }
        } catch (error) {
          if (isCurrent()) q("message").textContent = error.message;
        } finally {
          busy = false;
          controls.forEach((control) => { control.disabled = leaving; });
        }
      };
      q("permission").addEventListener("click", () => {
        const data = { revision: source.permission.revision, allow_content: q("content").checked };
        if (data.allow_content && source.kind === "brain_dump_v2") {
          const hash = source.source_hash || source.review?.source_hash;
          if (!hash) {q("message").textContent="Review the exact user messages before granting permission.";return;}
          data.reviewed_source_hash = hash;
        }
        if (active.dirty() && !root.confirm("Discard unsaved preference edits and change writing permission?")) return;
        return run(async () => {
          try {
            source = await request(url + "/permission", { method: "POST", body: JSON.stringify(data) });
          } catch (error) {
            source = await request(url); await reviewSource();
            if (isCurrent()) render();
            throw error;
          }
          await reviewSource();
          preferences = await request("/api/posts/voice-preferences");
        });
      });
      q("save")?.addEventListener("click", () => {
        if (native?.pending()) { q("message").textContent = "Wait for the writing request to finish before changing preferences."; return; }
        if (native?.dirty() && !root.confirm("Discard unsaved request guidance and save reviewed preferences?")) return;
        if (!q("reuse").checked) { q("message").textContent = "Explicitly approve reuse before saving preferences. Temporary guidance needs no permanent profile."; return; }
        const data = { revision: preferences.revision, enabled: true, text: q("text").value, conversation_id: id, authorization_revision: source.permission.revision };
        return run(async () => { preferences = await request("/api/posts/voice-preferences", { method: "POST", body: JSON.stringify(data) }); });
      });
      q("reset").addEventListener("click", () => {
        if (active.dirty() && !root.confirm("Discard unsaved edits and reset reusable preferences?")) return;
        return run(async () => {
          preferences = await request("/api/posts/voice-preferences", { method: "POST", body: JSON.stringify({ revision: preferences.revision, enabled: false, text: "", conversation_id: null, authorization_revision: null }) });
        });
      });
    }
    render();
  }

  function canLeave(path) {
    if (!active) return true;
    if ((active.pending() || active.dirty()) && !root.confirm("Writing preferences have unsaved changes or a pending save. Leave this page?")) {
      root.history?.replaceState(null, "", "#" + active.path);
      return false;
    }
    active.lock();
    active = null;
    return true;
  }
  const api = { catalogHtml, sourceHtml, storageNotice, mountHome, mountSource, canLeave, isDirty: () => !!active?.dirty(), isPending: () => !!active?.pending() };
  root.ACCConversationPosts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
