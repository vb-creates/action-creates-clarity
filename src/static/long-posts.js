"use strict";
(function (root) {
  const e = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const hashText = async text => Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");
  function html(source, preferences) {
    return `<section class="voice-composer"><h3>Choose an angle, then write</h3><p data-long-availability role="status">Checking Long Post availability…</p>
      <p>Select your words from this saved Brain Dump. Topic suggestions and drafting are separate requests. Nothing generates when this page opens.</p>
      ${source.turns.map((t,i) => `<article class="voice-turn"><label><input type="checkbox" data-long-whole="${i}">Use message ${e(t.sequence)}</label><textarea readonly rows="3" data-long-material="${i}" aria-label="Select words in message ${e(t.sequence)}">${e(t.text)}</textarea><button type="button" class="text-button" data-long-span="${i}">Use highlighted words</button></article>`).join("")}
      <label for="long-guidance">Optional writing guidance</label><textarea id="long-guidance" data-long-guidance maxlength="2000" rows="2"></textarea>
      ${preferences.enabled && preferences.usable ? '<label class="voice-consent"><input type="checkbox" data-long-style>Include my reviewed reusable writing preferences</label>' : ""}
      <button type="button" class="secondary-button" data-long-prepare>Review topic request</button><div data-long-review></div>
      <label class="voice-consent"><input type="checkbox" data-long-consent disabled><span data-long-consent-label>Review this exact request before granting permission.</span></label>
      <button type="button" class="primary-button" data-long-generate disabled>Suggest three topics</button>
      <button type="button" class="text-button" data-long-topics-new>Review a new topic request</button>
      <p data-long-message role="status"></p><div data-long-topics></div><div data-long-results></div>
      <details><summary>Previous Long Post requests</summary><div data-long-history></div></details></section>`;
  }
  function batchesHtml(batches) {
    return batches.map(b => `<article class="writing-card"><p>${e(b.stage === "topics" ? "Topic suggestions" : "Long Post")} · ${e(b.status)} · ${b.provider === "mock" ? "Scripted offline check · NOT AI writing" : e(b.model)}</p><p>${e(b.notice)}</p>
      ${b.selected_topic ? `<p>Chosen angle: ${e(b.selected_topic.title)}</p>` : ""}
      ${b.items.map(d => `<a href="#posts/draft/${e(d.draft_id)}">Edit / reopen saved Long Post · revision ${e(d.revision)}</a>`).join("")}
      ${root.ACCNativeWriting.evaluationHtml(b.evaluation)}</article>`).join("");
  }
  function mount({ host, source, preferences, request, storage = root.localStorage, hash = hashText, identify = () => root.crypto.randomUUID() }) {
    host.innerHTML = html(source, preferences);
    const q = name => host.querySelector("[data-long-" + name + "]");
    const all = Array.from(host.querySelectorAll("input,textarea,button"));
    const wholes = Array.from(host.querySelectorAll("[data-long-whole]"));
    const spans = Array.from(host.querySelectorAll("[data-long-span]"));
    const materials = Array.from(host.querySelectorAll("[data-long-material]"));
    materials.forEach((m,i) => { m.value = source.turns[i].text.replace(/\r\n?/g, "\n"); });
    const selected = new Map();
    let busy = false, leaving = false, loaded = false, prepared = null, topicBatch = null, chosen = null, savedGuidance = "";
    let availability = { provider: "ai", available: false };
    const base = "/api/posts/brain-dumps/" + encodeURIComponent(source.id) + "/long-posts";
    const stage = () => chosen ? "draft" : "topics";
    const allowed = () => (availability.stages?.[stage()] || availability).available;
    const input = () => ({ source: { type: "brain_dump_conversation", conversation_id: source.id,
      authorization_revision: source.permission.revision, preference_revision: q("style")?.checked ? preferences.revision : null,
      selections: [...selected.entries()].sort((a,b) => a[0]-b[0]).map(([,value]) => ({...value})) },
      guidance: q("guidance").value, stage: stage(), topic_batch_id: chosen ? topicBatch.id : null, topic_id: chosen?.id || null });
    const key = () => "acc-long-posts-v1:" + source.id + ":" + availability.provider + ":" + prepared.context_sha256;
    function update() {
      all.forEach(c => { c.disabled = busy || leaving; });
      host.querySelectorAll("[data-long-topic]").forEach(c => { c.disabled = busy || leaving; });
      q("prepare").disabled = busy || leaving || !loaded;
      q("prepare").textContent = chosen ? "Review draft request for chosen topic" : "Review topic request";
      q("consent").disabled = busy || leaving || !prepared;
      q("generate").disabled = busy || leaving || !prepared || !q("consent").checked || !allowed();
      q("generate").textContent = (availability.provider === "mock" ? "Run offline check: " : "") + (chosen ? "Draft this Long Post" : "Suggest three topics");
    }
    function clearReview() { prepared = null; q("consent").checked = false; q("review").innerHTML = ""; }
    function changed() {
      clearReview(); topicBatch = null; chosen = null; q("topics").innerHTML = "";
      q("message").textContent = "Selection or guidance changed. Review a new topic request."; update();
    }
    async function run(work) {
      if (busy || leaving) return;
      busy = true; update();
      try { await work(); }
      catch (error) { if (host.isConnected) q("message").textContent = error.message + " Your selected words and guidance remain here; retries reuse the same request identity."; }
      finally { busy = false; if (host.isConnected) update(); }
    }
    function showTopics(batch) {
      topicBatch = batch; chosen = null;
      q("topics").innerHTML = `<h4>Choose one of three angles</h4><p>${batch.provider === "mock" ? "Scripted source-passage labels, NOT AI topic discovery." : "Check that these represent genuinely different ideas you actually expressed."}</p>` +
        batch.output.topics.map(t => `<article class="writing-card"><button type="button" class="secondary-button" data-long-topic="${e(t.id)}">${e(t.title)}</button><p>${e(t.angle)}</p><details><summary>Source passage</summary><blockquote>${e(t.source_quote)}</blockquote></details></article>`).join("");
      host.querySelectorAll("[data-long-topic]").forEach(button => button.addEventListener("click", () => {
        if (busy || leaving) return;
        chosen = topicBatch.output.topics.find(t => t.id === button.getAttribute("data-long-topic"));
        clearReview();
        q("message").textContent = "Chosen angle: " + chosen.title + ". Review and separately authorize the draft request. No draft generated yet.";
        host.querySelectorAll("[data-long-topic]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
        update();
      }));
    }
    function restoreTopics(batch) {
      // Reopen immutable choices without provider activity; the server rechecks live permission on prepare/generate.
      const original = batch.request;
      if (!original || original.source.authorization_revision !== source.permission.revision) return;
      selected.clear();
      original.source.selections.forEach(s => {
        const i = source.turns.findIndex(t => t.id === s.turn_id);
        if (i >= 0) selected.set(i, {...s});
      });
      wholes.forEach((c,i) => { const s = selected.get(i); c.checked = !!s && s.start === 0 && s.end === Array.from(source.turns[i].text).length; });
      q("guidance").value = original.guidance;
      if (q("style")) q("style").checked = original.source.preference_revision !== null;
      savedGuidance = original.guidance;
      showTopics(batch);
    }
    wholes.forEach((c,i) => c.addEventListener("change", () => {
      if (c.checked) selected.set(i, {turn_id: source.turns[i].id, start: 0, end: Array.from(source.turns[i].text).length});
      else selected.delete(i);
      changed();
    }));
    spans.forEach((c,i) => c.addEventListener("click", () => {
      const offsets = root.ACCNativeWriting.span(source.turns[i].text, materials[i].selectionStart, materials[i].selectionEnd);
      if (offsets.start === offsets.end) { q("message").textContent = "Highlight some of your words first."; return; }
      selected.set(i, {turn_id: source.turns[i].id, ...offsets}); wholes[i].checked = false; changed();
    }));
    q("guidance").addEventListener("input", changed);
    q("style")?.addEventListener("change", changed);
    q("consent").addEventListener("change", update);
    q("topics-new").addEventListener("click", changed);
    q("prepare").addEventListener("click", () => run(async () => {
      if (!selected.size) throw new Error("Select your actual words from this saved Brain Dump.");
      const data = input();
      for (const s of data.source.selections) s.expected_text_sha256 = await hash(source.turns.find(t => t.id === s.turn_id).text);
      prepared = await request(base + "/prepare", {method:"POST", body:JSON.stringify(data)});
      prepared.request = data;
      if (!host.isConnected) return;
      q("consent").checked = false;
      q("review").innerHTML = `<details open><summary>Exact ${e(stage())} request</summary><h4>Selected user words</h4><pre>${e(prepared.source.quote)}</pre><h4>Writing guidance</h4><pre>${e(prepared.guidance)}</pre>${prepared.selected_topic ? `<h4>Chosen topic</h4><pre>${e(prepared.selected_topic.title)}\n${e(prepared.selected_topic.angle)}</pre>` : ""}${root.ACCNativeWriting.evaluationHtml(prepared.evaluation)}</details>`;
      q("consent-label").textContent = availability.provider === "mock" ? "I approve this exact source, guidance and topic for an offline scripted check only. No external permission."
        : "I authorize this one displayed request to OpenAI, including selected words, message metadata, guidance and chosen topic, within the displayed limits.";
      q("message").textContent = "Prepared locally. Review and grant separate permission; no generation has run.";
    }));
    q("generate").addEventListener("click", () => {
      if (!prepared || !q("consent").checked || !allowed()) return;
      return run(async () => {
        let id = storage.getItem(key());
        if (!id) { id = identify(); storage.setItem(key(), id); }
        const batch = await request("/api/long-posts", {method:"POST", body:JSON.stringify({...prepared.request,
          request_id:id, context_sha256:prepared.context_sha256, allow_external:availability.provider !== "mock"})});
        savedGuidance = q("guidance").value;
        if (!host.isConnected) return;
        clearReview();
        q("results").innerHTML = batchesHtml([batch]);
        q("message").textContent = batch.notice;
        if (batch.stage === "topics" && batch.status === "complete") showTopics(batch);
        if (availability.stages) {
          availability.stages[batch.stage].available = false;
          q("message").textContent += " This stage's provider attempt is spent; no automatic retry.";
        }
      });
    });
    const ready = request(base).then(data => {
      if (!host.isConnected) return;
      loaded = true; availability = data.availability;
      q("availability").textContent = availability.notice;
      q("history").innerHTML = batchesHtml(data.batches);
      const topics = data.batches.find(b => b.stage === "topics" && b.status === "complete");
      if (topics) restoreTopics(topics);
      update();
    }).catch(error => { if (host.isConnected) q("message").textContent = error.message; });
    update();
    return {ready, pending:()=>busy, dirty:()=>q("guidance").value !== savedGuidance,
      lock:()=>{ leaving = true; update(); }};
  }
  const api = {html, mount, batchesHtml};
  root.ACCLongPosts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
