"use strict";

(function (root) {
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isThread = (conversation) => conversation?.purpose === "daily_brain_dump" && conversation?.brain_dump?.version === 2;
  const apiBase = (conversation) => `${isThread(conversation) ? "/api/brain-dump/threads" : "/api/conversations"}/${encodeURIComponent(conversation.id)}`;
  const href = (id) => `#brain-dump/${encodeURIComponent(id)}`;

  function entryHtml() {
    return `<section class="brain-dump-panel" aria-labelledby="brain-dump-title"><h2 id="brain-dump-title">Brain Dump</h2><p>A place to talk things through. Start anywhere, and come back whenever you like.</p><button type="button" class="primary-button" id="brain-dump-start">Start a new conversation</button><p id="brain-dump-start-error" role="alert"></p><div id="brain-dump-recent"></div></section>`;
  }

  function cardsHtml(threads) {
    if (!threads.length) return `<p>No conversations here yet. Your sent messages will be saved when you start.</p>`;
    return `<ul class="brain-dump-list">${threads.map((thread) => `<li><h3>${escape(thread.title)}</h3><p>${escape(thread.excerpt || "No messages sent yet.")}</p><p class="brain-dump-detail">${escape(new Date(thread.updated_at).toLocaleString())} · ${Number(thread.message_count)} saved message${thread.message_count === 1 ? "" : "s"}${thread.paused_at ? " · Saved for later" : ""}${thread.status === "response_failed" ? " · Reply unavailable; your message is saved" : thread.status === "thinking" ? " · Waiting for a reply" : ""}</p><a class="secondary-button" href="${href(thread.id)}">${thread.paused_at ? "Open saved conversation" : "Continue conversation"}<span class="brain-dump-sr-only">: ${escape(thread.title)}</span></a></li>`).join("")}</ul>`;
  }

  function mountList(host, { request, limit = 3, history = false }) {
    let offset = 0;
    let query = "";
    let revision = 0;
    host.innerHTML = `${history ? '<h2>Brain Dump conversations</h2><form id="brain-dump-search-form"><label for="brain-dump-search">Search your conversations</label><div class="brain-dump-search"><input id="brain-dump-search" type="search" maxlength="200"><button class="secondary-button" type="submit">Search</button></div></form>' : '<h3>Pick up where you left off</h3>'}<div class="brain-dump-results" aria-live="polite"></div>`;
    const results = host.querySelector(".brain-dump-results");
    async function load(moveFocus = false) {
      const attempt = ++revision;
      results.innerHTML = '<p role="status">Opening your conversations…</p>';
      try {
        const page = await request(`/api/brain-dump/threads?limit=${limit}&offset=${offset}&q=${encodeURIComponent(query)}`);
        if (attempt !== revision || !host.isConnected) return;
        results.innerHTML = cardsHtml(page.threads) + (history
          ? `<div class="brain-dump-pages"><button type="button" class="secondary-button" data-page="previous" ${offset === 0 ? "disabled" : ""}>Previous conversations</button><p>${page.total ? `${offset + 1}–${offset + page.threads.length} of ${page.total}` : "No matching conversations"}</p><button type="button" class="secondary-button" data-page="next" ${offset + limit >= page.total ? "disabled" : ""}>More conversations</button></div>`
          : '<p><a href="#history">See all conversations in History</a></p>');
        results.querySelector('[data-page="previous"]')?.addEventListener("click", () => { offset = Math.max(0, offset - limit); return load(true); });
        results.querySelector('[data-page="next"]')?.addEventListener("click", () => { offset += limit; return load(true); });
        if (moveFocus) { results.tabIndex = -1; results.focus(); }
      } catch {
        if (attempt !== revision || !host.isConnected) return;
        results.innerHTML = '<p role="alert">Your conversations could not be opened. Your saved messages have not been changed.</p><button type="button" class="secondary-button" data-retry-list>Try again</button>';
        results.querySelector("[data-retry-list]").addEventListener("click", () => load(true));
      }
    }
    host.querySelector("#brain-dump-search-form")?.addEventListener("submit", (event) => {
      event.preventDefault(); query = host.querySelector("#brain-dump-search").value; offset = 0; return load(true);
    });
    return load();
  }

  function savedSubmittedMessage(before, after, text, method) {
    const sequence = before.turns.reduce((highest, turn) => Math.max(highest, turn.sequence || 0), 0);
    return after.turns.some((turn) => turn.speaker === "user" && turn.sequence > sequence && turn.text === text && turn.input_method === method);
  }

  const pendingKey = (id) => `acc-brain-dump-pending-v1:${id}`;
  const recoveryPrefix = (id) => `acc-brain-dump-recovery-v1:${encodeURIComponent(id)}:`;
  const recoveryFallback = new Map();
  const newRecoveryId = () => root.crypto.randomUUID();
  const sequenceOf = (conversation) => conversation.turns.reduce((highest, turn) => Math.max(highest, turn.sequence || 0), 0);
  const validRecovery = (entry) => entry && typeof entry.id === "string" && /^[A-Za-z0-9-]{1,100}$/.test(entry.id)
    && (entry.confirmed === true && typeof entry.turn_id === "string" || entry.discarded === true
      || Number.isSafeInteger(entry.sequence) && entry.sequence >= 0 && typeof entry.text === "string"
        && ["text", "voice"].includes(entry.method) && typeof entry.submitted === "boolean");

  function writeRecovery(storage, id, entry) {
    const key = recoveryPrefix(id) + entry.id;
    recoveryFallback.set(key, entry);
    try { storage.setItem(key, JSON.stringify(entry)); recoveryFallback.delete(key); return true; }
    catch { return false; }
  }

  function recoveryRecords(storage, id) {
    const prefix = recoveryPrefix(id);
    const records = new Map();
    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        try {
          const entry = JSON.parse(storage.getItem(key));
          if (validRecovery(entry) && key === prefix + entry.id) records.set(entry.id, entry);
        } catch { /* One damaged record must not hide other recovery copies. */ }
      }
      // Read the former single receipt without overwriting or deleting it. Its
      // replacement/tombstone takes precedence, even if removal later fails.
      const legacy = JSON.parse(storage.getItem(pendingKey(id)) || "null");
      const entry = legacy && { ...legacy, id: "legacy", submitted: true };
      if (validRecovery(entry) && !records.has("legacy")) records.set("legacy", entry);
    } catch { /* The current page retains copies when browser storage fails. */ }
    for (const [key, entry] of [...recoveryFallback]) {
      if (!key.startsWith(prefix)) continue;
      records.set(entry.id, entry);
      writeRecovery(storage, id, entry);
    }
    return [...records.values()];
  }
  const pendingSubmissions = (storage, id) => recoveryRecords(storage, id).filter((entry) => !entry.confirmed && !entry.discarded);
  const pendingSubmission = (storage, id) => pendingSubmissions(storage, id)[0] || null;
  const recoveryStorageSafe = (id) => ![...recoveryFallback].some(([key, entry]) => (!id || key.startsWith(recoveryPrefix(id))) && !entry.confirmed && !entry.discarded);

  function keepCapturedSpeech(storage, conversation, id, text) {
    const existing = recoveryRecords(storage, conversation.id).find((entry) => entry.id === id);
    if (existing?.submitted || existing?.confirmed || existing?.discarded) return existing;
    const entry = { id, sequence: sequenceOf(conversation), text, method: "voice", submitted: false };
    writeRecovery(storage, conversation.id, entry);
    return entry;
  }

  function trackSubmission(storage, conversation, text, method, recoveryId = null) {
    // A retry reuses its own record; a new thought always gets a separate key.
    // Separate keys also prevent two tabs from replacing a shared queue value.
    const existing = recoveryId && pendingSubmissions(storage, conversation.id).find((entry) => entry.id === recoveryId);
    const entry = existing || { id: newRecoveryId(), sequence: sequenceOf(conversation), text, method };
    const submitted = { ...entry, sequence: entry.submitted ? entry.sequence : sequenceOf(conversation), submitted: true };
    writeRecovery(storage, conversation.id, submitted);
    return submitted;
  }

  function settleSubmissions(storage, conversation, preferredId = null) {
    const records = recoveryRecords(storage, conversation.id);
    const used = new Set(records.filter((entry) => entry.confirmed).map((entry) => entry.turn_id));
    const pending = records.filter((entry) => !entry.confirmed && !entry.discarded && entry.submitted);
    if (preferredId) pending.sort((a, b) => Number(b.id === preferredId) - Number(a.id === preferredId));
    const settled = [];
    for (const entry of pending) {
      const saved = conversation.turns.find((turn) => turn.id && !used.has(turn.id) && turn.speaker === "user"
        && turn.sequence > entry.sequence && turn.text === entry.text && turn.input_method === entry.method);
      if (!saved) continue;
      used.add(saved.id);
      // Retain only the binding, not a second copy of confirmed text. A later
      // check must never consume this same saved turn for a different thought.
      writeRecovery(storage, conversation.id, { id: entry.id, confirmed: true, turn_id: saved.id });
      if (entry.id === "legacy") { try { storage.removeItem(pendingKey(conversation.id)); } catch { /* Binding wins. */ } }
      settled.push(entry);
    }
    return settled;
  }
  const settleSubmission = (storage, conversation) => settleSubmissions(storage, conversation)[0] || false;

  function discardRecovery(storage, conversationId, id) {
    try {
      storage.setItem(recoveryPrefix(conversationId) + id, JSON.stringify({ id, discarded: true }));
      recoveryFallback.delete(recoveryPrefix(conversationId) + id);
      return true;
    } catch { return false; }
  }

  function joinSpeech(left, right) {
    return left + (left && right && !/\s$/.test(left) && !/^\s/.test(right) ? " " : "") + right;
  }

  function createVoiceCapture({ Recognition, baseText = "", lang = "en", onText, onState, onEnd,
    schedule = setTimeout, cancel = clearTimeout }) {
    // Browser recognition only: no MediaRecorder, audio upload, provider key or
    // background restart. Every observed word remains a reviewable text draft.
    const recognition = new Recognition();
    const start = recognition.start.bind(recognition);
    const stop = recognition.stop.bind(recognition);
    const abort = recognition.abort?.bind(recognition);
    let slots = [], text = baseText, ended = false, stopping = false, timer = null, error = "";
    let resolveFinished;
    recognition.brainDumpFinished = new Promise((resolve) => { resolveFinished = resolve; });
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = true;
    const finish = () => {
      if (ended) return;
      ended = true;
      if (timer !== null) cancel(timer);
      onState(error ? "error" : text ? "captured" : "idle", error || (text ? "" : "No words were captured. You can try again or type."));
      resolveFinished();
      onEnd();
    };
    const deadline = () => {
      if (ended || timer !== null) return;
      timer = schedule(() => {
        if (ended) return;
        error ||= "The microphone did not finish normally. Check the captured words before sending; the ending may be incomplete.";
        try { abort?.(); } catch { /* Preserve the text even when the browser cannot stop cleanly. */ }
        finish();
      }, 3000);
    };
    recognition.start = () => {
      onState("starting", "");
      try { start(); }
      catch { error = "The microphone could not start. Your draft is still here. You can type instead."; finish(); }
    };
    recognition.stop = () => {
      if (ended || stopping) return;
      stopping = true;
      onState("stopping", error);
      try { stop(); }
      catch { error ||= "The microphone could not finish normally. Review the captured text before sending."; }
      deadline();
    };
    recognition.onstart = () => { if (!ended && !stopping) onState("listening", ""); };
    recognition.onresult = (event) => {
      if (ended) return;
      const results = event?.results;
      if (!results || !Number.isInteger(results.length) || results.length < 0) return;
      const next = slots.slice(0, results.length);
      for (let index = 0; index < results.length; index += 1) {
        const result = results[index];
        if (typeof result?.[0]?.transcript !== "string") continue;
        // The result list is a snapshot, not an append-only event stream.
        // Replayed final results must not duplicate words; interim words can change.
        if (!next[index]?.final) next[index] = { text: result[0].transcript, final: Boolean(result.isFinal) };
      }
      slots = next;
      text = slots.reduce((value, slot) => slot ? joinSpeech(value, slot.text) : value, baseText);
      onText(text);
    };
    recognition.onerror = (event) => {
      if (ended) return;
      error = {
        "not-allowed": "Microphone permission was not granted. Allow it in your browser settings or type instead. Your draft is still here.",
        "service-not-allowed": "Your browser has blocked speech recognition. You can type instead. Your draft is still here.",
        "audio-capture": "No working microphone was found. Check your microphone or type instead. Your draft is still here.",
        "network": "The browser speech service could not connect. Review any captured words or type instead.",
        "no-speech": "No speech was detected. You can try again or type. Any captured words are still here.",
        "aborted": "Listening stopped. Any captured words are still here for you to review.",
        "language-not-supported": "Your browser cannot transcribe this language. You can type instead.",
      }[event?.error] || "Speech recognition stopped with an error. Any captured words are still here for you to review.";
      onState("error", error);
      deadline();
    };
    recognition.onnomatch = () => recognition.onerror({ error: "no-speech" });
    recognition.onend = finish;
    return recognition;
  }

  function handoffHtml(packet) {
    const destination = packet.destination.toUpperCase();
    return `<h3>Selected material for ${escape(destination)}</h3><p>Source conversation: ${escape(packet.conversation_id)} · ${escape(packet.conversation_created_at)}</p><p>These are historical user reports, not confirmed decisions or an approved project plan. Assistant suggestions and unsent drafts are excluded.</p>${packet.sources.map((source) => `<article class="conversation-turn user"><p>${escape(source.text)}</p><small>Message ${escape(source.turn_id)} · ${escape(source.created_at)} · ${escape(source.input_method)}</small></article>`).join("")}<p role="status">${packet.effective_status === "needs_new_preview" ? "New Brain Dump evidence or a discovery review was saved. This selection needs a new preview before use." : `Saved status: ${escape(packet.status)}.`}</p><p>LEARN and BUILD connections are not integrated yet. No target activity, paid request or project change has been created.</p>${packet.status === "preview" && packet.fresh ? '<label><input type="checkbox" id="handoff-consent"> I approve using only these selected words for the named destination. This does not approve a paid request or project plan.</label><button type="button" class="primary-button" id="handoff-approve" disabled>Approve selected material</button>' : ""}${packet.status === "preview" ? '<button type="button" class="secondary-button" id="handoff-reject">Reject this handoff</button><button type="button" class="text-button" id="handoff-cancel">Cancel this handoff</button>' : ""}${packet.status === "approved" ? '<button type="button" class="secondary-button" id="handoff-revoke">Withdraw approval</button>' : ""}<button type="button" class="secondary-button" id="handoff-reload">Reload saved decision</button><button type="button" class="text-button" id="handoff-back">Back to handoffs</button><details><summary>Decision history</summary><ol>${packet.history.map((event) => `<li>${escape(event.action)} · ${escape(event.created_at)} · revision ${Number(event.revision)}</li>`).join("") || '<li>No approval or rejection recorded.</li>'}</ol></details><p id="handoff-error" role="alert"></p>`;
  }

  function mountHandoffs(host, { conversation, request, isCurrent = () => host.isConnected }) {
    // Lazy, explicitly opened source-side workflow; no destination API is called.
    const base = `${apiBase(conversation)}/handoffs`;
    const users = conversation.turns.filter((turn) => turn.id && turn.speaker === "user");
    let busy = false, version = 0, offset = 0, pending = null;
    const current = () => host.isConnected && isCurrent();
    const errorText = (message) => { if (current()) host.querySelector("#handoff-error").textContent = message; };
    const showPacket = (packet) => {
      host.innerHTML = handoffHtml(packet);
      const consent = host.querySelector("#handoff-consent");
      const approve = host.querySelector("#handoff-approve");
      consent?.addEventListener("change", () => { approve.disabled = !consent.checked; });
      for (const action of ["approve", "reject", "cancel", "revoke"]) {
        const button = host.querySelector(`#handoff-${action}`);
        button?.addEventListener("click", async () => {
          if (busy || !current() || action === "approve" && !consent?.checked) return;
          busy = true; button.disabled = true;
          const attempt = ++version;
          try {
            const result = await request(`${base}/${encodeURIComponent(packet.id)}/review`, { method: "POST", body: JSON.stringify({
              revision: packet.revision, preview_digest: packet.preview_digest, action, consent: action === "approve",
            }) });
            if (current() && attempt === version) showPacket(result);
          } catch (error) { if (current() && attempt === version) errorText(`${error.message} Your source conversation has not changed. Reload the saved decision before changing it.`); }
          finally { busy = false; if (current() && attempt === version && button.isConnected) button.disabled = false; }
        });
      }
      host.querySelector("#handoff-reload").addEventListener("click", async () => {
        if (busy || !current()) return;
        const attempt = ++version; busy = true;
        try {
          const result = await request(`${base}/${encodeURIComponent(packet.id)}`);
          if (current() && attempt === version) showPacket(result);
        } catch (error) { if (current() && attempt === version) errorText(error.message); }
        finally { busy = false; }
      });
      host.querySelector("#handoff-back").addEventListener("click", () => { if (!busy) return load(); });
    };
    const select = (destination) => {
      host.innerHTML = `<h3>Prepare material for ${destination.toUpperCase()}</h3><p>Choose saved user messages. Your original conversation stays here. Nothing goes to an AI provider or destination in this step.</p><label><input id="handoff-all" type="checkbox"> Use all saved user messages in this conversation</label>${users.map((turn) => `<label class="conversation-turn user"><input type="checkbox" id="handoff-source-${escape(turn.id)}"> Message ${Number(turn.sequence)} · ${escape(turn.created_at)}<p>${escape(turn.text)}</p></label>`).join("")}<button type="button" class="primary-button" id="handoff-preview">Preview selected material</button><button type="button" class="text-button" id="handoff-selection-cancel">Cancel</button><p id="handoff-error" role="alert"></p>`;
      host.querySelector("#handoff-all").addEventListener("change", (event) => {
        for (const turn of users) host.querySelector(`#handoff-source-${turn.id}`).disabled = event.target.checked;
      });
      host.querySelector("#handoff-preview").addEventListener("click", async () => {
        if (busy || !current()) return;
        const all = host.querySelector("#handoff-all").checked;
        const ids = users.filter((turn) => host.querySelector(`#handoff-source-${turn.id}`).checked).map((turn) => turn.id).sort();
        if (!all && !ids.length) { errorText("Choose at least one saved user message."); return; }
        const selection = all ? { mode: "conversation" } : { mode: "messages", turn_ids: ids };
        const signature = JSON.stringify({ destination, selection });
        if (!pending || pending.signature !== signature) pending = { signature, id: root.crypto.randomUUID() };
        const attempt = ++version; busy = true;
        const button = host.querySelector("#handoff-preview"); button.disabled = true;
        try {
          const packet = await request(base, { method: "POST", body: JSON.stringify({ id: pending.id, destination, selection }) });
          if (current() && attempt === version) { pending = null; showPacket(packet); }
        } catch (error) { if (current() && attempt === version) errorText(`${error.message} Your selection is still here. Retrying the same selection reuses its preview ID.`); }
        finally { busy = false; if (current() && attempt === version && button.isConnected) button.disabled = false; }
      });
      host.querySelector("#handoff-selection-cancel").addEventListener("click", () => { if (!busy) { pending = null; return load(); } });
    };
    const load = async () => {
      if (busy || !current()) return;
      const attempt = ++version; busy = true;
      host.innerHTML = '<h2>LEARN / BUILD handoffs</h2><p role="status">Opening saved handoffs…</p><p id="handoff-error" role="alert"></p>';
      try {
        const page = await request(`${base}?limit=10&offset=${offset}`);
        if (!current() || attempt !== version) return;
        host.innerHTML = `<h2>LEARN / BUILD handoffs</h2><p>Prepare selected saved words for a destination, then review and approve. Connections to the destination modules are still pending; this does not start learning, a project or a paid request.</p><button type="button" class="secondary-button" id="handoff-learn" ${users.length ? "" : "disabled"}>Prepare for LEARN</button><button type="button" class="secondary-button" id="handoff-build" ${users.length ? "" : "disabled"}>Prepare for BUILD</button>${users.length ? "" : "<p>Save a message in this conversation before preparing a handoff.</p>"}<ul>${page.handoffs.map((packet) => `<li>${escape(packet.destination.toUpperCase())} · ${escape(packet.effective_status)} · ${escape(packet.created_at)} <button type="button" id="handoff-open-${escape(packet.id)}">Review saved selection</button></li>`).join("") || "<li>No handoffs saved.</li>"}</ul><button type="button" id="handoff-previous" ${offset ? "" : "disabled"}>Previous handoffs</button><button type="button" id="handoff-next" ${offset + 10 < page.total ? "" : "disabled"}>More handoffs</button><button type="button" class="text-button" id="handoff-close">Close handoffs</button><p id="handoff-error" role="alert"></p>`;
        for (const destination of ["learn", "build"]) host.querySelector(`#handoff-${destination}`).addEventListener("click", () => { if (!busy) select(destination); });
        for (const packet of page.handoffs) host.querySelector(`#handoff-open-${packet.id}`).addEventListener("click", () => { if (!busy) showPacket(packet); });
        host.querySelector("#handoff-next").addEventListener("click", () => { if (!busy && offset + 10 < page.total) { offset += 10; return load(); } });
        host.querySelector("#handoff-previous").addEventListener("click", () => { if (!busy && offset) { offset -= 10; return load(); } });
        host.querySelector("#handoff-close").addEventListener("click", () => { if (!busy) closed(); });
      } catch (error) {
        if (current() && attempt === version) {
          errorText(`${error.message} Your conversation and drafts are unchanged.`);
          host.insertAdjacentHTML("beforeend", '<button type="button" id="handoff-list-retry">Try opening handoffs again</button>');
          host.querySelector("#handoff-list-retry").addEventListener("click", load);
        }
      } finally { busy = false; }
    };
    const closed = () => {
      host.innerHTML = '<button type="button" class="secondary-button" id="handoff-show">Use saved thoughts with LEARN or BUILD</button>';
      host.querySelector("#handoff-show").addEventListener("click", load);
    };
    closed();
  }

  function chatConversationHtml(conversation, options) {
    const {draft='',retrying=false,uncertain=false,voice={},offline=false,recoveries=[],pendingReview=false,pendingSend=false}=options;
    const paused=Boolean(conversation.brain_dump.paused_at),thinking=conversation.status==='thinking',failed=conversation.status==='response_failed';
    const blocked=thinking || failed || uncertain;
    const turns=conversation.turns.map((turn,index)=>`<article class="conversation-turn ${turn.speaker}" data-conversation-speaker="${turn.speaker}" data-conversation-turn="${index}"><span class="acc-chat-author">${turn.speaker==='user'?'You':'ACC'}</span><p>${escape(turn.text)}</p>${turn.speaker==='assistant'?`<button type="button" class="text-button acc-copy-reply" id="acc-copy-turn-${index}" data-copy-turn="${index}" aria-label="Copy ACC response">Copy</button><span role="status"></span>`:''}</article>`).join('');
    const recovery=recoveries.map(entry=>`<div class="voice-preview"><strong>${entry.method==='voice'?'Spoken':'Written'} thought · ${entry.submitted?'Saving not confirmed':'Not sent yet'}</strong><p>${escape(entry.text)}</p><p>This thought is kept in this browser.</p>${paused?'':`<button type="button" class="secondary-button" id="brain-dump-send-recovery-${escape(entry.id)}" ${blocked?'disabled':''}>Check and send this thought</button>`}<button type="button" class="text-button" id="brain-dump-discard-recovery-${escape(entry.id)}">Remove this browser copy</button></div>`).join('');
    const feedback=uncertain?'<p role="status">We could not confirm whether your message was saved. Check before sending it again.</p><button id="brain-dump-check" type="button">Check saved message</button>':
      thinking?`<p class="acc-chat-thinking" role="status">${pendingReview?'Your message is saved and ready to send. No AI request is running.':'ACC is replying…'}</p>${!retrying&&!pendingReview?'<button id="brain-dump-check" type="button" class="text-button">Check for a reply</button>':''}`:'';
    const pausedCopy=paused?`<div class="acc-chat-paused"><p>Your conversation is saved for later.${draft?' You also have an unsent draft in this browser.':''}</p><button id="brain-dump-reopen" type="button" class="secondary-button">Continue writing</button></div>`:'';
    const mic='<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>';
    const composer=paused?pausedCopy:`<form id="conversation-form" class="acc-chat-composer">
      <label for="conversation-text" class="acc-chat-sr-only">Your next written thought</label>
      <textarea id="conversation-text" class="conversation-input" rows="1" maxlength="10000" aria-describedby="brain-dump-draft-status acc-chat-keyboard-help" placeholder="Message ACC…">${escape(draft)}</textarea>
      <div class="acc-chat-compose-actions"><button id="voice-listen" type="button" class="acc-chat-speak" aria-pressed="false" aria-describedby="brain-dump-microphone-privacy voice-status" ${!voice.recognition?'disabled':''}>${mic}<span>Speak</span></button><span id="voice-status" role="status" aria-live="polite"></span><button id="brain-dump-send-text" type="submit" class="acc-chat-send" aria-label="Send message" title="Send message" ${blocked || !draft.trim()?'disabled':''}><span aria-hidden="true">↑</span></button></div>
      <p id="brain-dump-draft-status" class="acc-chat-sr-only" role="status">${draft?'Unsent draft from this browser. It is not a saved message yet.':'Text in this box is not sent until you choose Send message.'}</p>
      </form>`;
    return `<div class="brain-dump-view acc-chat">
      <header class="acc-chat-header"><div><a class="back-link" href="#today">← Today</a><h1 id="brain-dump-heading" tabindex="-1">${escape(conversation.title)}</h1></div><button id="brain-dump-pause" type="button" class="text-button">Save and leave</button></header>
      <section id="brain-dump-feed" class="acc-chat-feed" aria-label="Brain Dump conversation" tabindex="0"><div class="acc-chat-thread"><div class="conversation-transcript">${turns || '<div class="acc-chat-empty"><h2>What’s on your mind?</h2><p>Start anywhere. We can work it through together.</p></div>'}</div><div class="acc-chat-feedback">${feedback}${pendingReview&&pendingSend?'<button id="native-daily-resume" type="button" class="secondary-button">Send saved message</button>':''}${failed?`<p role="status">ACC could not reply. Your message is saved.</p>${paused?'':`<button id="conversation-retry" type="button" class="secondary-button" ${retrying?'disabled':''}>Try the reply again</button>`}`:''}${recovery}</div></div></section>
      <div class="acc-chat-dock"><button id="brain-dump-latest" class="acc-chat-latest" type="button" hidden>↓ Latest messages</button><div id="conversation-error" class="acc-chat-status" role="status" aria-live="polite"></div>${composer}<div class="acc-chat-foot"><span id="acc-chat-keyboard-help">Enter to send · Shift+Enter for a new line</span><details id="native-chat-options" class="acc-chat-options"><summary>Context and tools</summary><div class="acc-chat-tool-content"><p class="brain-dump-detail">${offline?'AI replies are unavailable offline. You can still save your messages.':'Messages you send are saved on this computer before ACC replies.'}</p><details><summary>Speech options and privacy</summary><p id="brain-dump-microphone-privacy">Your browser handles transcription and may send audio to its speech service. ACC keeps only the text you choose to send. Start the microphone only when you want to speak.</p><button id="speaker-toggle" type="button" class="text-button" aria-pressed="${Boolean(voice.enabled)}" aria-label="${voice.enabled?'Mute automatic ACC speech':'Enable automatic ACC speech'}">${voice.enabled?'🔊':'🔇'}</button><button id="speaker-stop" type="button" class="text-button" ${voice.speech?'':'disabled'}>Stop speaking</button>${conversation.turns.some(t=>t.speaker==='assistant')?'<button id="speaker-replay" type="button" class="text-button">Replay response</button>':''}</details><div id="native-chat-tools"></div></div></details></div></div></div>`;
  }

  function conversationHtml(conversation, options) {
    if (options.chatLayout) return chatConversationHtml(conversation, options);
    const { draft = "", retrying = false, uncertain = false, voice = {}, offline = false, pendingSpeech = "", recoveries = [], pendingReview = false, pendingSend = false } = options;
    const paused = Boolean(conversation.brain_dump.paused_at);
    const failed = conversation.status === "response_failed";
    const thinking = conversation.status === "thinking";
    const disabled = failed || thinking || uncertain;
    const latestAssistant = conversation.turns.some((turn) => turn.speaker === "assistant");
    const sending = conversation.turns.some((turn) => turn.speaker === "user" && !turn.id);
    return `<div class="brain-dump-view"><a class="back-link" href="#today">← Back to Today</a><h1 id="brain-dump-heading" tabindex="-1">${escape(conversation.title)}</h1><p>There is no need to have it all figured out. Talk about whatever is on your mind.</p><p class="brain-dump-detail">${offline ? "AI replies are unavailable offline. You can still save your messages." : "Your sent messages are saved on this computer before ACC replies."}</p><button type="button" class="secondary-button" id="brain-dump-pause">Save and leave</button><section class="conversation-card" aria-label="Brain Dump conversation"><div class="conversation-transcript">${conversation.turns.map((turn, index) => `<article class="conversation-turn ${turn.speaker}" data-conversation-speaker="${turn.speaker}" data-conversation-turn="${index}"><span>${turn.speaker === "user" ? (turn.id ? "You · Saved message" : "You · Sending message…") : "ACC"}</span><p>${escape(turn.text)}</p></article>`).join("") || '<p>Start anywhere. You can write a little or a lot.</p>'}</div>
      ${thinking || uncertain ? `<p role="status">${uncertain ? "We could not check whether your message was saved. Check before sending it again." : sending ? "Sending your message. Please wait for confirmation that it is saved." : pendingReview ? "Your message is saved and ready to send. No AI request is running." : "Your message is saved. Waiting for ACC’s reply…"}</p>${pendingReview ? "" : '<button type="button" class="secondary-button" id="brain-dump-check">Check for a reply</button>'}` : ""}
      ${pendingReview && pendingSend ? '<button type="button" class="primary-button" id="native-daily-resume">Send saved message</button>' : ''}
      ${failed ? `<p role="status">ACC could not reply. Your message is saved.</p>${paused ? "" : `<button type="button" class="secondary-button" id="conversation-retry" ${retrying ? "disabled" : ""}>${retrying ? "Trying the saved message…" : "Try the reply again"}</button>`}` : ""}
      <p id="conversation-error" role="alert" class="error-box"></p>
      ${recoveries.filter((entry) => paused || entry.id !== voice.recoveryId).map((entry) => `<div class="voice-preview"><strong>${entry.method === "voice" ? "Spoken" : "Written"} thought · ${entry.submitted ? "Saving not confirmed" : "Not sent yet"}</strong><p>${escape(entry.text)}</p><p>This thought is kept in this browser.</p>${paused ? '<p>Choose Continue writing to send it.</p>' : `${entry.method === "voice" && !entry.submitted ? `<button type="button" class="secondary-button" id="brain-dump-edit-recovery-${escape(entry.id)}" ${disabled ? "disabled" : ""}>Edit this transcript</button>` : ""}<button type="button" class="secondary-button" id="brain-dump-send-recovery-${escape(entry.id)}" ${disabled ? "disabled" : ""}>Check and send this thought</button>`}<button type="button" class="text-button" id="brain-dump-discard-recovery-${escape(entry.id)}">Remove this browser copy</button></div>`).join("")}
      ${!paused && voice.recoveryId ? `<button type="button" class="text-button" id="brain-dump-discard-recovery-${escape(voice.recoveryId)}">Remove this browser copy of the recognized speech</button>` : ""}
      ${paused && pendingSpeech ? `<div class="voice-preview"><strong>Spoken thought · Saving not confirmed</strong><p>${escape(pendingSpeech)}</p><p>This thought is kept in this browser. Choose Continue writing to check or send it.</p></div>` : ""}
      ${paused && draft ? '<p role="status">You also have an unsent draft in this browser. Choose Continue writing to read or send it.</p>' : ""}
      ${paused ? '<p>Your conversation is saved for later. You can read it above or continue writing.</p><button type="button" class="primary-button" id="brain-dump-reopen">Continue writing</button>' : `<form id="conversation-form"><p id="brain-dump-microphone-privacy">Start the microphone only when you want to speak. Your browser handles transcription and may send audio to its speech service. ACC does not record or keep audio. Only text you choose to send becomes a saved message.</p><div class="voice-toolbar"><button type="button" class="voice-button" id="voice-listen" aria-pressed="false" aria-describedby="brain-dump-microphone-privacy voice-status" ${disabled || !voice.recognition ? "disabled" : ""}>Start microphone</button><span id="voice-status" role="status" aria-live="polite"></span><button type="button" class="text-button" id="speaker-toggle" aria-pressed="${Boolean(voice.enabled)}" aria-label="${voice.enabled ? "Mute automatic ACC speech" : "Enable automatic ACC speech"}">${voice.enabled ? "🔊" : "🔇"}</button><button type="button" class="text-button" id="speaker-stop" ${voice.speech ? "" : "disabled"}>Stop speaking</button>${latestAssistant ? '<button type="button" class="text-button" id="speaker-replay">Replay response</button>' : ""}</div><div id="voice-preview" class="voice-preview" ${voice.transcript ? "" : "hidden"}><label for="voice-transcript"><strong>Spoken draft · Review and edit before sending</strong></label><textarea id="voice-transcript" class="brain-dump conversation-input" aria-describedby="voice-transcript-help voice-transcript-status" ${disabled || voice.submitted ? "readonly" : ""}>${escape(voice.transcript || "")}</textarea><p id="voice-transcript-help">Stop the microphone to edit. Check words, unfinished thoughts and corrections. ACC does not tidy up or rewrite your transcript.</p><p id="voice-transcript-status" role="status">${voice.submitted ? "Saving is not confirmed. Check the saved message before editing this submitted copy." : "Not sent yet. This transcript is kept in this browser until you send it or remove it."}</p><button type="button" class="secondary-button" id="voice-send" ${disabled || !voice.transcript ? "disabled" : ""}>Send this transcript</button></div><label for="conversation-text" class="writing-heading">Your next written thought</label><textarea id="conversation-text" class="brain-dump conversation-input" maxlength="10000" aria-describedby="brain-dump-draft-status" ${disabled ? "disabled" : ""} placeholder="Write what is on your mind…">${escape(draft)}</textarea><p id="brain-dump-draft-status" role="status">${draft ? "Unsent draft from this browser. It is not a saved message yet." : "Text in this box is not sent until you choose Send message."}</p><button id="brain-dump-send-text" type="submit" class="primary-button" ${disabled ? "disabled" : ""}>Send message</button></form>`}</section></div>`;
  }

  const api = { isThread, apiBase, href, entryHtml, cardsHtml, mountList, savedSubmittedMessage,
    newRecoveryId, keepCapturedSpeech, recoveryStorageSafe, pendingSubmissions, settleSubmissions, discardRecovery,
    trackSubmission, pendingSubmission, settleSubmission, createVoiceCapture, handoffHtml, mountHandoffs, conversationHtml };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ACCBrainDump = api;
})(typeof window !== "undefined" ? window : globalThis);
