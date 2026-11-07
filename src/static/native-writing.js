"use strict";
(function (root) {
  const e = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const hashText = async (text) => Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");
  function span(text, first, last) {
    // Textarea offsets are UTF-16 and line-normalized; storage offsets are Unicode code points.
    const rawOffset = (display) => {
      let raw = 0, shown = 0;
      while (raw < text.length && shown < display) { raw += text[raw] === "\r" && text[raw + 1] === "\n" ? 2 : 1; shown++; }
      return Array.from(text.slice(0, raw)).length;
    };
    return { start: rawOffset(first), end: rawOffset(last) };
  }
  function evaluationHtml(evaluation) {
    if (!evaluation) return "";
    const terms = evaluation.policy || evaluation;
    const usage = evaluation.usage;
    const cost = evaluation.request_estimate_ceiling_usd ?? evaluation.estimate_usd ?? evaluation.maximum_estimate_usd;
    return `<p>OpenAI · ${e(terms.model || evaluation.model)} · at most ${e(terms.max_attempts || 1)} provider attempt · ${e(terms.max_output_tokens || 2400)} output tokens including reasoning.</p>
      ${cost !== undefined ? `<p>Conservative request estimate: up to $${e(Number(cost).toFixed(6))} USD before taxes/price changes. Failed or interrupted attempts are not automatically retried.</p>` : ""}
      ${evaluation.status ? `<p>Provider attempt: ${e(evaluation.status)}${evaluation.batch_status ? ` · Saved batch: ${e(evaluation.batch_status)}` : ""}. Returned model: ${e(evaluation.returned_model || "not reported")}.</p>` : ""}
      ${usage ? `<p>Reported usage: ${e(usage.input_tokens ?? "unknown")} input / ${e(usage.output_tokens ?? "unknown")} output tokens. Estimated cost: ${usage.estimated_cost_usd === null ? "unknown" : "$" + e(usage.estimated_cost_usd)}.</p>` : ""}
      ${evaluation.provider_request ? `<details><summary>Exact provider payload, including selected-message metadata and writing instructions</summary><pre>${e(JSON.stringify(evaluation.provider_request, null, 2))}</pre></details>` : ""}`;
  }
  function html(source, preferences) {
    return `<section class="voice-composer"><h3>Write from your selected words</h3><p data-native-availability role="status">Checking generation availability…</p>
      <p>Choose whole messages or highlight an exact span. Only the chosen words supply content and temporary language guidance.</p>
      ${source.turns.map((turn, index) => `<article class="voice-turn"><label><input type="checkbox" data-native-whole="${index}">Use message ${e(turn.sequence)}</label>
      <textarea data-native-material="${index}" aria-label="Select words in message ${e(turn.sequence)}" readonly rows="3">${e(turn.text)}</textarea>
      <button type="button" class="text-button" data-native-span="${index}">Use highlighted words</button></article>`).join("")}
      <label for="native-guidance">Optional writing guidance</label><textarea id="native-guidance" data-native-guidance maxlength="2000" rows="2"></textarea>
      ${preferences.enabled && preferences.usable ? '<label class="voice-consent"><input type="checkbox" data-native-style>Include my reviewed reusable writing preferences in this request</label>' : ""}
      <button type="button" class="secondary-button" data-native-prepare>Review selected words and voice guidance</button>
      <div data-native-review></div><label class="voice-consent"><input type="checkbox" data-native-consent disabled><span data-native-consent-label>Review the request before granting generation permission.</span></label>
      <button type="button" class="primary-button" data-native-generate disabled>Generate short posts</button>
      <button type="button" class="text-button" data-native-new>Start a separate attempt</button>
      <p data-native-message role="status"></p><div data-native-results></div>
      <details data-native-mock-panel><summary>Offline integration results · scripted, not AI writing</summary><div data-native-mock-results></div></details></section>`;
  }
  function mount({ host, source, preferences, request, storage = root.localStorage, hash = hashText, identify = () => root.crypto.randomUUID() }) {
    host.innerHTML = html(source, preferences);
    const q = (name) => host.querySelector("[data-native-" + name + "]");
    const controls = Array.from(host.querySelectorAll("input,textarea,button"));
    const wholes = Array.from(host.querySelectorAll("[data-native-whole]"));
    const spans = Array.from(host.querySelectorAll("[data-native-span]"));
    const materials = Array.from(host.querySelectorAll("[data-native-material]"));
    materials.forEach((material, index) => { material.value = source.turns[index].text.replace(/\r\n?/g, "\n"); });
    const selected = new Map();
    let busy = false, leaving = false, loaded = false, prepared = null, availability = { available: false, provider: "offline" }, savedGuidance = "";
    const base = "/api/posts/brain-dumps/" + encodeURIComponent(source.id);
    const input = () => ({ source: { type: "brain_dump_conversation", conversation_id: source.id,
      authorization_revision: source.permission.revision, preference_revision: q("style")?.checked ? preferences.revision : null,
      selections: [...selected.entries()].sort((a,b) => a[0] - b[0]).map(([,value]) => value) }, guidance: q("guidance").value });
    const key = () => "acc-native-writing-v1:" + source.id + ":" + availability.provider + ":" + prepared.context_sha256;
    function update() {
      controls.forEach((control) => { control.disabled = busy || leaving; });
      q("prepare").disabled = busy || leaving || !loaded;
      q("consent").disabled = busy || leaving || !prepared;
      q("generate").disabled = busy || leaving || !prepared || !availability.available || !q("consent").checked;
      q("new").disabled = busy || leaving || !!availability.evaluation;
      q("generate").textContent = availability.provider === "mock" ? "Run offline Short Posts check" : "Generate 3–5 short posts";
    }
    function changed() {
      prepared = null; q("consent").checked = false; q("review").innerHTML = ""; q("message").textContent = "Selection or guidance changed. Review the exact request again."; update();
    }
    async function run(work) {
      if (busy) return;
      busy = true; update();
      try { await work(); }
      catch (error) { if (host.isConnected) q("message").textContent = error.message + " Your selected words and guidance remain here."; }
      finally { busy = false; if (host.isConnected) update(); }
    }
    wholes.forEach((control, index) => control.addEventListener("change", () => {
      if (control.checked) selected.set(index, { turn_id: source.turns[index].id, start: 0, end: Array.from(source.turns[index].text).length });
      else selected.delete(index);
      changed();
    }));
    spans.forEach((control, index) => control.addEventListener("click", () => {
      const material = materials[index], offsets = span(source.turns[index].text, material.selectionStart, material.selectionEnd);
      if (offsets.start === offsets.end) { q("message").textContent = "Highlight some of your words first."; return; }
      selected.set(index, { turn_id: source.turns[index].id, ...offsets }); wholes[index].checked = false; changed();
    }));
    q("guidance").addEventListener("input", changed);
    q("style")?.addEventListener("change", changed);
    q("consent").addEventListener("change", update);
    q("prepare").addEventListener("click", () => run(async () => {
      if (!selected.size) throw new Error("Select your actual words in at least one message.");
      const data = input();
      for (const selection of data.source.selections) selection.expected_text_sha256 = await hash(source.turns.find(t => t.id === selection.turn_id).text);
      prepared = await request(base + "/prepare-writing", { method: "POST", body: JSON.stringify(data) });
      prepared.request = data;
      if (!host.isConnected) return;
      q("consent").checked = false;
      q("review").innerHTML = `<details open><summary>Exact request to review</summary><h4>Selected user words</h4><pre>${e(prepared.source.quote)}</pre><h4>Voice guidance that will be used</h4><pre>${e(prepared.guidance)}</pre>${evaluationHtml(prepared.evaluation)}</details>`;
      q("consent-label").textContent = availability.provider === "mock"
        ? "I approve this exact selection and guidance for an offline scripted check. This grants no external transmission permission."
        : prepared.evaluation ? `I authorize this one reviewed request to OpenAI (${prepared.evaluation.model}), including only the displayed selected words, message metadata and guidance, within these limits.` : "I authorize sending exactly these selected words and displayed guidance to OpenAI for this request.";
      q("message").textContent = "Request prepared locally. No generation has run. Review it and grant separate permission.";
    }));
    const display = (batch) => {
      const html = root.ACCShortPosts.batchesHtml([batch]);
      if (batch.provider === "mock") { q("mock-results").innerHTML = html; q("mock-panel").open = true; }
      else q("results").innerHTML = html;
      q("message").textContent = batch.notice;
      if (batch.evaluation) { availability.available = false; q("message").textContent += " The single provider attempt is spent; no automatic retry."; }
    };
    q("generate").addEventListener("click", () => {
      if (!prepared || !q("consent").checked || !availability.available) return;
      return run(async () => {
        let identifier = storage.getItem(key());
        if (!identifier) { identifier = identify(); storage.setItem(key(), identifier); }
        const batch = await request("/api/writing-generation", { method: "POST", body: JSON.stringify({
          ...prepared.request, request_id: identifier, context_sha256: prepared.context_sha256, allow_external: availability.provider !== "mock",
        }) });
        savedGuidance = q("guidance").value;
        if (host.isConnected) display(batch);
      });
    });
    q("new").addEventListener("click", () => {
      q("consent").checked = false;
      try { if (prepared) storage.removeItem(key()); q("message").textContent = "A separate attempt requires permission again."; }
      catch { q("message").textContent = "Browser storage is unavailable; a separate attempt cannot be started."; }
      update();
    });
    const ready = request(base + "/writing-generations").then((data) => {
      if (!host.isConnected) return;
      loaded = true; availability = data.availability;
      q("availability").textContent = availability.evaluation ? availability.notice : availability.provider === "mock" ? "Offline integration check only. Outputs are scripted, not AI writing; no external calls."
        : availability.available ? "AI generation is available only after exact-request review and consent." : "AI is disabled. Saved drafts remain usable; no excerpts are substituted for AI writing.";
      if (data.batches.length) display(data.batches[0]);
      q("mock-panel").hidden = availability.provider !== "mock" && !data.batches.some(batch => batch.provider === "mock");
      update();
    }).catch((error) => { if (host.isConnected) q("message").textContent = error.message; });
    update();
    return { ready, pending: () => busy, dirty: () => q("guidance").value !== savedGuidance, lock: () => { leaving = true; controls.forEach(c => { c.disabled = true; }); } };
  }
  const api = { html, mount, span, evaluationHtml };
  root.ACCNativeWriting = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
