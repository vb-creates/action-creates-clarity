"use strict";

const $ = (selector) => document.querySelector(selector);
const main = $("#main");
const state = { config: null, sessions: [], memory: { person: [], business: [] }, learn: [], session: null, busy: false, memoryTab: "person", buildProjects: [] };
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const e = escapeHtml;
const DRAFT_KEY = "acc-daily-draft-v1";
const CONVERSATION_DRAFT_PREFIX = "acc-conversation-draft-v1:";
const SPEAKER_ENABLED_KEY = "acc-speaker-enabled-v1";
const SPEAKER_VOICE_KEY = "acc-speaker-voice-v1";
let routeVersion = 0;
let toastTimer;
let planConfirmation = null;
let buildProjectConfirmation = null;
let conversationRetryingId = null;
let sharedRefreshOwner = null;
const voiceState = {
  recognition: null, conversationId: null, transcript: "", input: "idle", inputError: "", speech: "",
  selectedVoiceId: "", activeUtterance: null,
};
let speechPlayback = null;

async function api(path, options = {}) {
  const owners=window.ACCStorageOwners, publicRequest=["/api/config","/api/storage-owners"].includes(path);
  const owner=owners?.current(), epoch=owners?.token();
  const headers={"Content-Type":"application/json",...options.headers};
  if(owners?.active()&&!publicRequest&&owner){
    headers["X-ACC-Storage-Owner"]=owner;
    headers["X-ACC-Ownership-Manifest"]=owners.manifest();
  }
  const response=await fetch(path,{...options,headers});
  const body=await response.json();
  if(!publicRequest&&owners?.active()&&(owners.current()!==owner||owners.token()!==epoch)){
    throw new Error("Storage owner changed. This response was not applied to the new view.");
  }
  if(!response.ok){const error=new Error(body.error||"Your saved records are safe.");error.status=response.status;throw error;}
  return body;
}

function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 4500);
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dateLabel(value, options = { month: "long", day: "numeric", year: "numeric" }) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", options);
}

function getDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch { return null; }
}

function storeDraft(draft) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); return true; } catch { return false; }
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* A saved database session remains safe. */ }
}

function conversationDraftKey(conversationId) { return `${CONVERSATION_DRAFT_PREFIX}${conversationId}`; }
function getConversationDraft(conversationId) {
  try { return localStorage.getItem(conversationDraftKey(conversationId)) || ""; } catch { return ""; }
}
function saveConversationDraft(conversationId, text) {
  try { localStorage.setItem(conversationDraftKey(conversationId), text); } catch { /* The on-screen composer remains usable. */ }
}
function clearConversationDraft(conversationId) {
  try { localStorage.removeItem(conversationDraftKey(conversationId)); } catch { /* A saved turn remains authoritative. */ }
}
function speakerEnabled() {
  try {
    const stored = localStorage.getItem(SPEAKER_ENABLED_KEY);
    return window.ACCVoiceSelection?.speakerEnabledFromStored(stored) ?? stored !== "off";
  } catch { return true; }
}
function setSpeakerEnabled(enabled) {
  try { localStorage.setItem(SPEAKER_ENABLED_KEY, enabled ? "on" : "off"); } catch { /* Keep this page's setting. */ }
}
function savedSpeakerVoiceId() {
  try { return localStorage.getItem(SPEAKER_VOICE_KEY) || ""; } catch { return ""; }
}
function saveSpeakerVoiceId(identifier) {
  try { localStorage.setItem(SPEAKER_VOICE_KEY, identifier); } catch { /* The current page can still keep its voice. */ }
}
function recognitionConstructor() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
function speechSupported() { return "speechSynthesis" in window && "SpeechSynthesisUtterance" in window; }

function draftValues() {
  return { id: $("#session-id").value, date: $("#session-date").value, title: $("#session-title").value, raw_brain_dump: $("#brain-dump").value, networking_input: "" };
}

function updateDraft() {
  const draft = draftValues();
  const saved = storeDraft(draft);
  const words = draft.raw_brain_dump.trim() ? draft.raw_brain_dump.trim().split(/\s+/).length : 0;
  $("#word-count").textContent = `${words.toLocaleString()} words`;
  $("#draft-status").textContent = saved ? "Draft saved in this browser" : "Browser draft storage unavailable";
}

async function refreshData() {
  if(window.ACCStorageOwners){
    const ready=await window.ACCStorageOwners.ensure({request:api,host:$("#storage-owner-controls"),main,
      navigate:async path=>{history.replaceState(null,"","#"+path);return route();}});
    if(!ready)return false;
  }

  [state.sessions, state.memory, state.learn] = await Promise.all([api("/api/sessions"), api("/api/memory"), api("/api/learn")]);
  state.nativeCapabilities = await api("/api/capabilities").catch(()=>({native_brain_dump:false}));
  const sharedAI=state.nativeCapabilities.native_ai;
  const sharedOwner=state.nativeCapabilities.storage_owner;
  if((sharedAI?.project_history || sharedAI?.codex_history) && sharedOwner && sharedRefreshOwner!==sharedOwner){
    sharedRefreshOwner=sharedOwner;
    try {state.sharedRefreshNotice=(await api('/api/project-context/history/refresh',{method:'POST',body:JSON.stringify({reason:'app_open'})})).notice;}
    catch {state.sharedRefreshNotice='Shared-context refresh unavailable. Saved context remains dated; freshness is unverified.';}
  }
  const learnLink = document.querySelector('[data-nav="learn"]');
  if (learnLink) learnLink.setAttribute("href", state.nativeCapabilities.contextual_learn &&
    (!state.nativeCapabilities.owner_routing || state.nativeCapabilities.contextual_learn_write) ? "#learn/context" : "#learn");
  $("#history-count").textContent = state.sessions.length;
}

function setNavigation(view) {
  document.querySelectorAll("[data-nav]").forEach((link) => {
    const active = link.dataset.nav === view;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  });
  $("#page-label").textContent = view[0].toUpperCase() + view.slice(1);
}

function renderToday() {
  // A running legacy Python process does not advertise this version. Editing
  // static assets alone must not activate the newly prepared TODAY experience.
  if(state.nativeCapabilities?.today_marketing && state.nativeCapabilities.today_conversation_ux===1){
    main.innerHTML='<section id="native-entry"></section>';
    const host=$("#native-entry");
    import('/today-marketing.js').then(()=>import('/today-conversation.js')).then(()=>{if(host.isConnected)window.ACCTodayConversation.mount({host,request:api,nativeAI:state.nativeCapabilities.native_ai||null,
      navigate:async hash=>{history.replaceState(null,"","#"+hash);return route();}});}).catch(()=>{if(host.isConnected)host.innerHTML='<p>TODAY could not open. Your saved conversations are still in <a href="#history">History</a>.</p>';});
    return;
  }
  if(state.nativeCapabilities?.owner_routing){
    const daily=state.nativeCapabilities.native_ai?.experience==="daily";
    main.innerHTML='<h1>'+e(state.nativeCapabilities.role==="native"?"Today":"Your selected storage owner")+'</h1><p>'+(daily?'Open a conversation and Send. ChatGPT connects when you send; Connections and context shows which source history is available.':'Open a saved conversation or start one. Records stay with this selected owner. '+(state.nativeCapabilities.native_ai?.available?'AI transmission requires your approval for each reviewed request.':'AI replies are currently disabled.')+' Connected ingestion is disabled.')+'</p><section id="native-entry"></section>';
    if(state.nativeCapabilities.project_context_connected)main.insertAdjacentHTML("beforeend",'<section><h2>Where were we?</h2><p>Review Gita/Codex proposals and your saved business decisions before asking ACC what to focus on today.</p><a href="#project-context">Review business context</a></section>');
    if(state.nativeCapabilities.native_brain_dump){
      if(state.nativeCapabilities.today_marketing){
        window.ACCMarketingNativeAI=state.nativeCapabilities.native_ai||null;
        const host=$("#native-entry");
        import('/today-marketing.js').then(()=>{if(host.isConnected)window.ACCTodayMarketing.mount({host,request:api,navigate:async hash=>{history.replaceState(null,"","#"+hash);return route();}});}).catch(()=>{if(host.isConnected)host.textContent='TODAY briefing unavailable. Your saved conversations remain in History.';});
        return;
      }
      if(state.nativeCapabilities.native_write)window.ACCNativeBrainDump.mountEntry({host:$("#native-entry"),request:api,
        nativeAI:state.nativeCapabilities.native_ai || null,
        navigate:async hash=>{history.replaceState(null,"","#"+hash);return route();},isCurrent:()=>!!$("#native-entry")});
      else window.ACCBrainDump.mountList($("#native-entry"),{request:api});
    }else main.insertAdjacentHTML("beforeend",'<p><a href="#history">Open saved history</a> · <a href="#build">BUILD</a> · <a href="#learn">LEARN</a> · <a href="#posts/history">Saved writing</a></p>');
    return;
  }

  const draft = getDraft() || { id: crypto.randomUUID(), date: localDate(), title: "Morning thoughts", raw_brain_dump: "", networking_input: "" };
  const memoryCount = state.memory.person.length + state.memory.business.length;
  main.innerHTML = `
    <div class="intro intro-row"><div><div class="eyebrow">A fresh page. A step forward.</div><h1>What's on your mind, VB?</h1><p>Let your thoughts out. We'll find the thread that leads to action.</p></div><div class="date-stamp"><span>${e(dateLabel(localDate(), { month: "short" }).toUpperCase())}</span><strong>${e(new Date().getDate())}</strong></div></div>
    <div class="today-layout"><div>
      <form id="session-form" class="writing-card">
        <input id="session-id" type="hidden" value="${e(draft.id)}">
        <div class="card-toolbar"><label for="session-date">SESSION</label><input id="session-date" type="date" required value="${e(draft.date)}"><span class="toolbar-dot">·</span><input id="session-title" class="title-input" aria-label="Session title" maxlength="120" required value="${e(draft.title)}"></div>
        <div class="writing-heading"><label for="brain-dump">Your unfiltered thoughts</label><span>No need to make it make sense yet.</span></div>
        <textarea id="brain-dump" class="brain-dump" required maxlength="100000" placeholder="What happened? What did you learn? What's pulling at you?&#10;&#10;A conversation. A small win. Something that isn't working. An idea you can't let go of.&#10;&#10;Start anywhere…">${e(draft.raw_brain_dump)}</textarea>
        <div class="writing-meta"><span><i class="draft-dot"></i><span id="draft-status">Your space to think out loud</span></span><span id="word-count">0 words</span></div>
        <div class="network-input"><strong>People</strong><p>When configured, ACC starts with Dan Koe's recent public post and helps you find one real conversation. It never sends your full raw thoughts to a social provider.</p></div>
        <div id="form-error" class="error-box" role="alert"></div>
        <div class="form-footer"><p>Raw thoughts saved before processing.</p><div class="form-actions"><button class="secondary-button" id="conversation-button" type="button">Start conversation</button><button class="primary-button" id="process-button" type="submit">Process Session <span class="arrow" aria-hidden="true">↗</span></button></div></div>
      </form><p class="process-caption">Your original words stay intact. Every session adds context.</p>
      <div class="sample-bar"><span>Need a starting point?</span><button type="button" class="text-button" id="sample-button">Try the September 4 example ↗</button></div>
    </div><aside class="today-aside"><div class="direction-card"><span class="side-label">THINK → MAKE → LEARN</span><h2>Thinking should<br>lead somewhere.</h2><p>A daily conversation that moves you and your business forward.</p><div class="flow-steps"><div class="flow-step"><span>01</span><div><strong>Find the signal</strong><p>What changed. What matters.</p></div></div><div class="flow-step"><span>02</span><div><strong>Take it into the world</strong><p>Three posts. Five conversations.</p></div></div><div class="flow-step"><span>03</span><div><strong>Build one useful thing</strong><p>Something a real person can try.</p></div></div></div></div><div class="memory-nudge"><strong>You're not starting from zero. <span>◈</span></strong><p>${memoryCount ? `${memoryCount} memory entries from ${state.sessions.length} saved session${state.sessions.length === 1 ? "" : "s"}. Your earlier thinking comes with you.` : "Your first session starts your memory. Tomorrow, this conversation will have context."}</p><a href="#memory">See what I remember ↗</a></div><p class="mode-note">${state.config.mode === "offline" ? "<strong>Offline preview is on.</strong><br>Try the full flow with rule-based outputs. Add an API key in .env for your AI partner." : `<strong>AI is connected.</strong><br>Processing sends this session, supplied accounts and prior context to OpenAI. Saved records stay in your local database.`}</p></aside></div>`;
  $("#session-form").addEventListener("input", updateDraft);
  $("#session-form").addEventListener("submit", submitSession);
  $("#conversation-button").addEventListener("click", startConversation);
  $("#sample-button").addEventListener("click", loadSample);
  if (draft.raw_brain_dump) updateDraft();
  if (state.nativeCapabilities?.native_brain_dump && window.ACCNativeBrainDump) {
    main.insertAdjacentHTML("afterbegin", '<section id="native-entry"></section>');
    window.ACCNativeBrainDump.mountEntry({host:$("#native-entry"),request:api,
      nativeAI:state.nativeCapabilities.native_ai || null,
      navigate:async hash=>{history.replaceState(null,"","#"+hash);return route();},
      owner:state.nativeCapabilities.native_storage_owner,isCurrent:()=>!!$("#native-entry")});
  }

}

async function loadSample() {
  if ($("#brain-dump").value.trim()) {
    toast("Your draft has text. Save it as a session before loading the example.");
    return;
  }
  try {
    const sample = await api("/api/sample");
    $("#session-date").value = sample.date;
    $("#session-title").value = sample.title;
    $("#brain-dump").value = sample.raw_brain_dump;
    updateDraft();
    toast("Example loaded. It does not add networking candidates.");
    $("#brain-dump").focus();
  } catch (error) { toast(error.message); }
}

async function startConversation() {
  if (state.busy) return;
  const draft = draftValues();
  state.busy = true;
  const button = $("#conversation-button");
  button.disabled = true;
  let initialResponse = null;
  try {
    const conversation = await api("/api/conversations", { method: "POST", body: JSON.stringify({ id: crypto.randomUUID(), date: draft.date, title: draft.title }) });
    if (draft.raw_brain_dump.trim()) {
      initialResponse = await api(`/api/conversations/${conversation.id}/turns`, { method: "POST", body: JSON.stringify({ text: draft.raw_brain_dump, input_method: "text" }) });
      clearDraft();
    }
    location.hash = `conversation/${conversation.id}`;
    if (initialResponse) {
      renderConversation(initialResponse.conversation, initialResponse.response);
      speakAssistantReply(initialResponse.response.reply);
    }
  } catch (error) {
    $("#form-error").textContent = error.message;
    button.disabled = false;
  } finally { state.busy = false; }
}

async function submitSession(event) {
  event.preventDefault();
  if (state.busy) return;
  const draft = draftValues();
  if (!draft.raw_brain_dump.trim()) { $("#brain-dump").focus(); return; }
  state.busy = true;
  const button = $("#process-button");
  button.disabled = true;
  $("#form-error").textContent = "";
  button.innerHTML = '<span class="spinner"></span> Saving your thoughts…';
  // Disable edits during the save so the draft cannot diverge from the immutable log.
  $("#session-form").querySelectorAll("input,textarea").forEach((input) => { input.disabled = true; });
  let saved;
  try {
    saved = await api("/api/sessions", { method: "POST", body: JSON.stringify(draft) });
    clearDraft();
    button.innerHTML = '<span class="spinner"></span> Finding the thread…';
    toast("Your original thoughts are saved. Processing the session now.");
    const result = await api(`/api/sessions/${saved.id}/process`, { method: "POST", body: "{}" });
    state.session = result;
    if(await refreshData()===false)return false;
    location.hash = `session/${saved.id}`;
  } catch (error) {
    if (saved) {
      toast(error.message);
      await refreshData().catch(() => {});
      location.hash = `session/${saved.id}`;
    } else if ($("#form-error")) {
      $("#form-error").textContent = error.message;
      button.disabled = false;
      button.innerHTML = 'Process Session <span class="arrow">↗</span>';
      $("#session-form").querySelectorAll("input,textarea").forEach((input) => { input.disabled = false; });
    }
  } finally { state.busy = false; }
}

function sectionHeading(number, title, detail = "") {
  return `<div class="section-heading"><span class="section-number">${number}</span><h2>${title}</h2>${detail ? `<span>${e(detail)}</span>` : ""}</div>`;
}

function renderUsage(usage) {
  if (!usage) return "";
  const tokenCount = (value) => typeof value === "number" ? value.toLocaleString() : "Not returned";
  const metrics = [
    ["Input tokens", usage.input_tokens],
    ["Cached input", usage.cached_input_tokens],
    ["Output tokens", usage.output_tokens],
    ["Reasoning tokens", usage.reasoning_tokens],
  ];
  const estimated = typeof usage.estimated_cost_usd === "number" ? `$${usage.estimated_cost_usd.toFixed(6)}` : "Not available";
  return `<section class="usage-card" aria-label="Live API usage"><div><span class="side-label">LIVE API USAGE</span><h2>${tokenCount(usage.total_tokens)} total tokens</h2><p>Combined from completed Responses API calls for ${e(usage.model || "the configured model")}. Token counts are the source of truth.</p></div><dl>${metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${tokenCount(value)}</dd></div>`).join("")}</dl><div class="usage-cost"><span>Estimated cost</span><strong>${estimated}</strong><small>${usage.model === "gpt-5.6-terra" ? "Terra input, cached input, cache-write, and output rates." : "No configured pricing estimate for this model."}</small></div></section>`;
}

function peopleTime(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.valueOf()) ? date.toLocaleString() : "Time unavailable";
}

function peopleReplyEditor(label, targetId, fieldId) {
  return `<div class="people-reply"><label for="${e(fieldId)}">${e(label)}</label><textarea id="${e(fieldId)}" maxlength="10000" placeholder="Write your reply in your own words…"></textarea><button class="secondary-button" data-people-reply="${e(targetId)}" data-people-reply-input="${e(fieldId)}">Reply on X ↗</button><p class="small-copy">ACC opens the correct X reply composer. You publish manually on X.</p></div>`;
}

function peopleProgressButton(item, action, label) {
  const complete = Boolean(item.progress?.[action]);
  return `<button class="secondary-button people-progress ${complete ? "complete" : ""}" data-people-progress="${e(item.id)}" data-people-action="${e(action)}" aria-pressed="${complete}">${complete ? "✓ " : "○ "}${e(label)}</button>`;
}

function renderDanPeopleWorkflow(item, session) {
  const assessment = item.assessment || {};
  const flow = assessment.people_workflow;
  const anchor = flow.anchor || {};
  const anchorAccount = anchor.account || {};
  const anchorPost = anchor.post || {};
  const commenter = item.supplied_data || {};
  const comment = flow.comment || {};
  const posts = item.supplied_data?.posts || [];
  const replyPrefix = `people-${item.id}`;
  const recent = flow.recent_posts_status === "unavailable"
    ? `<p class="notice">Recent original posts were unavailable. You can still open ${e(commenter.handle || "this profile")} on X.</p>`
    : posts.length ? `<div class="people-recent-posts">${posts.map((post, index) => `<article class="people-recent-post"><p>${e(post.text)}</p><span>${e(peopleTime(post.published_at))}</span><a href="${e(post.url)}" target="_blank" rel="noopener noreferrer">Open post on X ↗</a>${peopleReplyEditor("Your reply", post.provider_post_id, `${replyPrefix}-post-${index}`)}</article>`).join("")}</div>`
      : `<p class="notice">No usable recent original posts were available. You can still open the profile on X.</p>`;
  const fixtureNotice = session.people_status === "fixture" ? `<p class="notice">${e(session.people_notice || "Offline fixture preview — no live X data was requested.")}</p>` : "";
  return `<section class="section people-workflow" id="people">${sectionHeading("04", "Find one real conversation.", "DAN KOE → ONE PERSON")}${fixtureNotice}<p class="people-note">${e(item.origin === "discovery" ? "The post, comment, profile, and links below come from saved public provider data." : "")}</p><article class="people-step"><span class="side-label">01 · DAN KOE'S RECENT POST</span><div class="network-person"><h3>${e(anchorAccount.name)}</h3><a href="${e(anchorAccount.profile_url)}" target="_blank" rel="noopener noreferrer">${e(anchorAccount.handle)}</a></div><p class="people-source-text">${e(anchorPost.text)}</p><p class="small-copy">${e(peopleTime(anchorPost.published_at))} · <a href="${e(anchorPost.url)}" target="_blank" rel="noopener noreferrer">Open original post on X ↗</a></p>${peopleReplyEditor("Your reply", anchorPost.provider_post_id, `${replyPrefix}-anchor`)}</article><article class="people-step"><span class="side-label">02 · ONE COMMENT WORTH READING</span><div class="network-person"><h3>${e(commenter.name)}</h3><a href="${e(commenter.profile_url)}" target="_blank" rel="noopener noreferrer">${e(commenter.handle)}</a></div><blockquote class="people-comment">${e(comment.text)}</blockquote><p><strong>Why this person?</strong> ${e(assessment.why_this_person)}</p><p class="small-copy"><a href="${e(comment.url)}" target="_blank" rel="noopener noreferrer">Open this comment on X ↗</a></p>${peopleReplyEditor("Your reply", comment.provider_comment_id, `${replyPrefix}-comment`)}</article><article class="people-step"><span class="side-label">03 · EXPLORE THEIR PROFILE</span><div class="network-person"><h3>${e(commenter.name)}</h3><a href="${e(commenter.profile_url)}" target="_blank" rel="noopener noreferrer">${e(commenter.handle)} · Open profile on X ↗</a></div>${commenter.bio ? `<p>${e(commenter.bio)}</p>` : ""}<h3 class="people-recent-heading">Recent original posts</h3>${recent}</article><div class="people-progress-row"><span class="side-label">YOUR REPORTED PROGRESS</span>${peopleProgressButton(item, "replied_to_anchor", "Replied to Dan")}${peopleProgressButton(item, "replied_to_commenter", "Replied to commenter")}${peopleProgressButton(item, "engaged_posts", "Engaged with their posts")}${peopleProgressButton(item, "followed", "Followed")}</div><p class="small-copy">Opening X does not mark anything as complete. Mark only what you actually did.</p></section>`;
}

function renderPeople(session) {
  const selected = session.network.filter((item) => item.selected);
  const discovered = selected.filter((item) => item.origin === "discovery");
  const workflow = discovered.find((item) => item.assessment?.people_workflow?.version === 1);
  if (workflow) return renderDanPeopleWorkflow(workflow, session);
  const partialCoverage = session.social_discovery_diagnostic?.partial_anchor_coverage
    || session.social_discovery_diagnostic?.partial_candidate_coverage;
  if (discovered.length) {
    return `<section class="section" id="people">${sectionHeading("04", "Discover — Meet 5 new people today", `${discovered.length} new people`)}${session.people_status === "fixture" || partialCoverage ? `<p class="notice">${e(session.people_notice)}</p>` : ""}<div class="network-list">${discovered.map((item) => {
      const account = item.supplied_data; const assessment = item.assessment; const start = assessment.start_here; const found = assessment.found_through;
      return `<article class="network-row"><span class="rank">0${item.rank}</span><div><div class="network-person"><h3>${e(account.name)}</h3><a href="${e(account.profile_url)}" target="_blank" rel="noopener noreferrer">${e(account.handle)}</a><span>${typeof account.follower_count === "number" ? `${account.follower_count.toLocaleString()} followers` : "Follower count unavailable"}</span></div><div class="network-columns"><p><strong>Why you</strong>${e(assessment.why_you)}</p><p><strong>Why now</strong>${e(assessment.why_now)}</p>${found ? `<p><strong>Found through</strong>${e(found.label)}${found.anchor_post?.url ? ` · <a href="${e(found.anchor_post.url)}" target="_blank" rel="noopener noreferrer">Anchor post ↗</a>` : ""}</p>` : ""}</div>${start ? `<div class="network-angle"><strong>Start here</strong><p>${e(start.text)}</p><a href="${e(start.url)}" target="_blank" rel="noopener noreferrer">Open this post on X ↗</a></div>` : ""}<p class="small-copy"><a href="${e(account.profile_url)}" target="_blank" rel="noopener noreferrer">Open on X ↗</a></p></div></article>`;
    }).join("")}</div><p class="small-copy">Each recommendation is new to DISCOVER and grounded in stored public profile, post, and anchor-comment evidence.</p></section>`;
  }
  if (selected.length) {
    return `<section class="section" id="people">${sectionHeading("04", "Start a real conversation.", `${selected.length} historical manual recommendation${selected.length === 1 ? "" : "s"}`)}<div class="network-list">${selected.map((item) => {
      const candidate = item.supplied_data; const assessment = item.assessment;
      return `<article class="network-row"><span class="rank">0${item.rank}</span><div><div class="network-person"><h3>${e(candidate.name)}</h3>${candidate.profile_url ? `<a href="${e(candidate.profile_url)}" target="_blank" rel="noopener noreferrer">${e(candidate.handle)} ↗</a>` : ""}<span>${candidate.followers === null ? "Follower count not supplied" : `${candidate.followers.toLocaleString()} followers · supplied`}</span></div><div class="network-columns"><p><strong>Why this person</strong>${e(assessment.relevance)}</p><p><strong>A realistic connection</strong>${e(assessment.accessibility)}</p></div><div class="network-angle"><strong>${e(assessment.topic)}</strong><p>${e(assessment.angle)}</p></div></div></article>`;
    }).join("")}</div></section>`;
  }
  const fallbackMessages = {
    not_configured: "People discovery is not configured for this session.",
    unavailable: "People discovery is unavailable for this session.",
    error: "People discovery stopped before it finished. Core session results are still available.",
  };
  const message = session.people_notice || fallbackMessages[session.people_status] || "People discovery has no saved outcome for this session.";
  return `<section class="section" id="people">${sectionHeading("04", "Find one real conversation.")}<p class="notice">${e(message)}</p></section>`;
}

function xReplyComposerUrl(postId, text) {
  return `https://x.com/intent/post?in_reply_to=${encodeURIComponent(postId)}&text=${encodeURIComponent(text || "")}`;
}

function bindPeopleActions(session) {
  document.querySelectorAll("[data-people-reply]").forEach((button) => button.addEventListener("click", async () => {
    const input = document.getElementById(button.dataset.peopleReplyInput);
    const text = input?.value || "";
    if (text.trim()) {
      try { await navigator.clipboard.writeText(text); }
      catch { /* The reply is still carried by the X composer URL. */ }
    }
    window.open(xReplyComposerUrl(button.dataset.peopleReply, text), "_blank", "noopener");
    toast("X opened for your reply. Publish there, then mark what you actually did.");
  }));
  document.querySelectorAll("[data-people-progress]").forEach((button) => button.addEventListener("click", async () => {
    if (button.disabled) return;
    const item = session.network.find((candidate) => candidate.id === button.dataset.peopleProgress);
    if (!item) return;
    const action = button.dataset.peopleAction;
    const completed = !Boolean(item.progress?.[action]);
    button.disabled = true;
    try {
      const result = await api(`/api/networking/${encodeURIComponent(item.id)}/progress`, {
        method: "PATCH", body: JSON.stringify({ action, completed }),
      });
      item.progress = result.progress;
      button.classList.toggle("complete", completed);
      button.setAttribute("aria-pressed", String(completed));
      button.textContent = `${completed ? "✓ " : "○ "}${button.textContent.replace(/^[✓○]\s*/, "")}`;
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }));
}

function voiceStatusText() {
  if (voiceState.input === "listening") return "Listening…";
  if (voiceState.input === "captured") return "Speech captured. Review it, then send.";
  if (voiceState.input === "error") return voiceState.inputError || "Voice input is unavailable. You can type instead.";
  if (voiceState.input === "unsupported") return "Voice input is unavailable in this browser. You can type instead.";
  return voiceState.speech || "";
}

function updateVoiceUi() {
  const status = $("#voice-status");
  const preview = $("#voice-preview");
  const mic = $("#voice-listen");
  const send = $("#voice-send");
  if (status) status.textContent = voiceStatusText();
  if (preview) {
    const active = Boolean(voiceState.transcript && voiceState.conversationId);
    preview.hidden = !active;
    preview.querySelector("p").textContent = voiceState.transcript;
  }
  if (mic) mic.textContent = voiceState.input === "listening" ? "Stop listening" : "Speak";
  // Recognition finishes after the conversation view is rendered, so this transition cannot rely on render-time HTML.
  if (send) send.disabled = !(voiceState.input === "captured" && voiceState.transcript.trim() && !state.busy);
}

function selectedSpeakerVoice() {
  if (!speechSupported() || !window.ACCVoiceSelection) return null;
  const voices = window.speechSynthesis.getVoices();
  const preferred = voiceState.selectedVoiceId || savedSpeakerVoiceId();
  const voice = window.ACCVoiceSelection.selectVoice(voices, preferred);
  if (!voice) return null;
  const identifier = window.ACCVoiceSelection.voiceIdentifier(voice);
  voiceState.selectedVoiceId = identifier;
  if (identifier !== preferred) saveSpeakerVoiceId(identifier);
  return voice;
}

function speechPlaybackController() {
  if (!speechSupported() || !window.ACCVoiceSelection?.createSpeechPlaybackController) return null;
  if (speechPlayback) return speechPlayback;
  speechPlayback = window.ACCVoiceSelection.createSpeechPlaybackController({
    synthesis: window.speechSynthesis,
    Utterance: window.SpeechSynthesisUtterance,
    getVoice: selectedSpeakerVoice,
    onState: ({ status, utterance }) => {
      voiceState.activeUtterance = utterance;
      voiceState.speech = {
        waiting: "Waiting for ACC voice…",
        starting: "Starting ACC voice…",
        restarting: "Restarting ACC voice from the beginning…",
        speaking: "ACC is speaking…",
        error: "ACC voice could not start from the beginning. Replay the response to try again.",
        idle: "",
      }[status] || "";
      updateVoiceUi();
    },
  });
  return speechPlayback;
}

function stopSpeaking() {
  speechPlaybackController()?.stop();
}

function speakAssistantReply(text, autoplay = true) {
  if ((autoplay && !speakerEnabled()) || !speechSupported() || !text) return;
  speechPlaybackController()?.play(text);
}

function startVoiceRecognition(conversation) {
  if (state.busy) return;
  const Recognition = recognitionConstructor();
  if (!Recognition) {
    voiceState.input = "unsupported";
    updateVoiceUi();
    return;
  }
  if (voiceState.recognition) {
    voiceState.recognition.stop();
    return;
  }
  stopSpeaking();
  voiceState.conversationId = conversation.id;
  voiceState.transcript = "";
  voiceState.input = "idle";
  voiceState.inputError = "";
  const recognition = new Recognition();
  voiceState.recognition = recognition;
  recognition.lang = "en-US";
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onstart = () => { voiceState.input = "listening"; updateVoiceUi(); };
  recognition.onresult = (event) => {
    let finalText = voiceState.transcript;
    let interimText = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const text = event.results[index][0].transcript;
      if (event.results[index].isFinal) finalText += text;
      else interimText += text;
    }
    voiceState.transcript = finalText.trim();
    voiceState.input = voiceState.transcript ? "captured" : "listening";
    const preview = $("#voice-preview p");
    if (preview) preview.textContent = `${voiceState.transcript}${interimText ? `${voiceState.transcript ? " " : ""}${interimText}` : ""}`;
    updateVoiceUi();
  };
  recognition.onerror = (event) => {
    voiceState.input = "error";
    voiceState.inputError = event.error === "not-allowed" || event.error === "service-not-allowed"
      ? "Microphone permission was not granted. You can type instead."
      : "Voice input could not be captured. You can type instead.";
    updateVoiceUi();
  };
  recognition.onend = () => {
    voiceState.recognition = null;
    if (voiceState.input !== "error") voiceState.input = voiceState.transcript ? "captured" : "idle";
    updateVoiceUi();
  };
  try { recognition.start(); }
  catch { voiceState.recognition = null; voiceState.input = "error"; voiceState.inputError = "Voice input could not start. You can type instead."; updateVoiceUi(); }
}

function planConfirmationPanel(conversation) {
  if (planConfirmation?.conversationId !== conversation.id) return "";
  if (planConfirmation.stage === "unsent") {
    return `<div class="plan-confirmation notice"><strong>You have an unsent thought.</strong><p>Send it before creating a plan, or discard it to continue.</p><div class="form-actions"><button class="secondary-button" id="plan-send-draft" type="button">Send it first</button><button class="secondary-button" id="plan-discard-draft" type="button">Discard and continue</button><button class="text-button" id="plan-keep-talking" type="button">Keep talking</button></div></div>`;
  }
  return `<div class="plan-confirmation notice success"><strong>Ready to turn what we've discussed so far into today's plan?</strong><p>Only your saved turns will be used.</p><div class="form-actions"><button class="primary-button" id="plan-confirm" type="button">Create plan <span class="arrow">↗</span></button><button class="secondary-button" id="plan-keep-talking" type="button">Keep talking</button></div></div>`;
}

function buildProjectsPanel(projects, activeProjectId = "") {
  const cards = projects.map((project) => `<article class="build-project-card ${project.id === activeProjectId ? "active" : ""}"><div><span class="side-label">${e(project.status)}</span><h3>${e(project.name)}</h3><p>${e(project.description || "No description yet.")}</p></div><a class="secondary-button" href="#build/project/${e(project.id)}">${project.id === activeProjectId ? "Open workspace" : "Continue"} <span class="arrow">↗</span></a></article>`).join("");
  return `<section class="build-projects"><div class="section-heading"><div><span>YOUR PROJECTS</span><h2>Keep the thread.</h2></div></div>${cards || `<div class="empty-state build-project-empty"><h2>No project yet.</h2><p>Start by talking through something you may want to build. A workspace is created only when you choose it.</p></div>`}</section>`;
}

function buildProjectConfirmationPanel(conversation) {
  if (buildProjectConfirmation?.conversationId !== conversation.id) {
    return `<section class="build-project-create"><span class="side-label">WHEN YOU'RE READY</span><h2>Make this a project.</h2><p>Keep this conversation and give it a workspace you can return to.</p><button class="secondary-button" id="build-project-request" type="button">Create a dedicated workspace <span class="arrow">↗</span></button></section>`;
  }
  return `<section class="build-project-create"><span class="side-label">CREATE PROJECT</span><h2>Choose the workspace details.</h2><p>You can edit these later. Creating the project keeps this whole conversation.</p><form id="build-project-form"><label for="build-project-name">Project name</label><input id="build-project-name" maxlength="120" required placeholder="What are you building?"><label for="build-project-description">Short description</label><textarea id="build-project-description" maxlength="1000" placeholder="What is this project for?"></textarea><div id="build-project-error" class="error-box" role="alert"></div><div class="form-actions"><button class="primary-button" type="submit">Create workspace <span class="arrow">↗</span></button><button class="text-button" id="build-project-cancel" type="button">Keep exploring</button></div></form></section>`;
}

function buildProjectSettingsPanel(project) {
  if (!project) return "";
  return `<details class="build-project-settings"><summary>Project details</summary><form id="build-project-settings-form"><label for="build-project-settings-name">Name</label><input id="build-project-settings-name" maxlength="120" required value="${e(project.name)}"><label for="build-project-settings-description">Description</label><textarea id="build-project-settings-description" maxlength="1000">${e(project.description)}</textarea><label for="build-project-settings-status">Status</label><select id="build-project-settings-status">${["draft", "active", "paused", "completed", "archived"].map((status) => `<option value="${status}" ${project.status === status ? "selected" : ""}>${status[0].toUpperCase() + status.slice(1)}</option>`).join("")}</select><div class="form-actions"><button class="secondary-button" type="submit">Save project details</button></div></form></details>`;
}

function updateSpeakerToggle() {
  const toggle = $("#speaker-toggle");
  if (!toggle) return;
  const enabled = speakerEnabled();
  toggle.setAttribute("aria-pressed", String(enabled));
  toggle.setAttribute("aria-label", enabled ? "Mute automatic ACC speech" : "Enable automatic ACC speech");
  toggle.setAttribute("title", enabled ? "Mute automatic ACC speech" : "Enable automatic ACC speech");
  toggle.textContent = enabled ? "🔊" : "🔇";
}

function renderConversation(conversation, response = null, transcriptIntent = "preserve", buildView = null) {
  const priorTranscriptScroll = window.ACCConversationScroll?.captureTranscriptScroll($(".conversation-transcript"));
  const isBuildConversation = ["build_explore", "build_project"].includes(conversation.purpose);
  const isBuildExploration = conversation.purpose === "build_explore";
  const project = buildView?.project || conversation.project;
  const projects = buildView?.projects || state.buildProjects || [];
  document.title = `${conversation.title} · Conversation · Action Creates Clarity`;
  const turns = conversation.turns.map((turn, index) => `<article class="conversation-turn ${turn.speaker}" data-conversation-speaker="${turn.speaker}" data-conversation-turn="${index}"><span>${turn.speaker === "user" ? "YOU" : "ACC"}</span><p>${e(turn.text)}</p></article>`).join("");
  const failed = conversation.status === "response_failed";
  const retrying = conversationRetryingId === conversation.id;
  const unavailableRecognition = !recognitionConstructor();
  const finalizing = conversation.status === "finalizing";
  const ready = response?.ready_to_finalize;
  const latestAssistant = [...conversation.turns].reverse().find((turn) => turn.speaker === "assistant");
  const hasBuildUserTurn = conversation.turns.some((turn) => turn.speaker === "user");
  const linkedLearn = (conversation.learn_items || []).map((item) => `<p class="learn-context"><strong>Learning source to discuss:</strong> <a href="${e(item.source_url)}" target="_blank" rel="noopener noreferrer">${e(item.source_title)} ↗</a><br>${e(item.question_to_consider)}</p>`).join("");
  const draft = getConversationDraft(conversation.id);
  const controlsDisabled = conversation.status === "thinking" || finalizing || failed;
  if (voiceState.conversationId && voiceState.conversationId !== conversation.id) {
    voiceState.transcript = "";
    voiceState.input = "idle";
  }
  const conversationTitle = project?.name || (isBuildConversation ? "BUILD" : conversation.title);
  const conversationSubtitle = isBuildConversation
    ? (isBuildExploration ? "What are you currently trying to build? It does not need to be a fully formed idea. We can figure it out together." : (project?.description || "Keep the work moving through an ongoing conversation."))
    : "Talk it through. Only your own turns become evidence when you create today’s plan.";
  const conversationEmpty = isBuildConversation
    ? "Start anywhere. This BUILD conversation is saved locally and stays separate from your daily record."
    : "Start anywhere. ACC will keep this conversation separate from your daily record until you create a plan.";
  const buildControls = isBuildConversation ? "" : `${planConfirmationPanel(conversation)}`;
  const buildFooter = isBuildConversation
    ? "Your exact words are stored in this BUILD conversation before ACC responds."
    : (finalizing ? "Creating your daily session…" : "Your exact words are stored before ACC responds.");
  const buildActions = isBuildConversation ? "" : `<button class="secondary-button" id="plan-request" type="button" ${controlsDisabled ? "disabled" : ""}>Create today's plan</button>`;
  const buildWorkspace = isBuildConversation
    ? `${isBuildExploration ? (hasBuildUserTurn ? buildProjectConfirmationPanel(conversation) : `<section class="build-project-create"><span class="side-label">START WITH THE IDEA</span><p>Share one thought first. You can create a dedicated workspace when you are ready.</p></section>`) : `${project ? '<section class="build-git-connection" id="build-git-connection" aria-label="Project repository connection"></section><section class="build-git-connection" id="build-codex-connection" aria-label="Project Codex connection"></section>' : ""}${buildProjectSettingsPanel(project)}`}${buildProjectsPanel(projects, project?.id || "")}`
    : "";
  main.innerHTML = `<a class="back-link" href="${isBuildConversation ? "#build" : "#today"}">← ${isBuildConversation ? "BUILD" : "Daily session"}</a><div class="intro-row result-intro"><div><div class="eyebrow">${isBuildConversation ? "BUILD WORKSPACE" : "CONVERSATION BEFORE ADVICE"}</div><h1>${e(conversationTitle)}</h1><p>${e(conversationSubtitle)}</p></div><span class="badge">${conversation.status === "finalized" ? "Finished" : isBuildConversation ? (isBuildExploration ? "Exploring" : e(project?.status || "Project")) : "Conversation"}</span></div>${!isBuildConversation ? `<p><a class="secondary-button" href="#posts/brain-dump/${e(conversation.id)}">Write from this Brain Dump ↗</a></p>` : ""}<section class="conversation-card">${isBuildConversation ? "" : linkedLearn}<div class="conversation-transcript" aria-live="polite">${turns || `<p class="small-copy">${e(conversationEmpty)}</p>`}</div>${retrying ? `<p class="notice" id="conversation-retry-status" role="status">Trying ACC again with your saved turn…</p>` : ""}${!isBuildConversation && ready ? `<p class="notice success">ACC thinks there may be enough context to create today’s plan whenever you want. You can keep talking.</p>` : ""}${failed ? `<div class="notice">ACC could not respond. Your turn is saved.</div><button class="secondary-button" id="conversation-retry">Try again</button>` : ""}${!isBuildConversation && conversation.status === "finalized" && conversation.final_session_id ? `<a class="primary-button" href="#session/${e(conversation.final_session_id)}">Open today’s plan ↗</a>` : conversation.status !== "finalized" ? `<form id="conversation-form"><div class="voice-toolbar"><button class="voice-button" id="voice-listen" type="button" ${controlsDisabled || unavailableRecognition ? "disabled" : ""}>Speak</button><span id="voice-status" role="status" aria-live="polite">${unavailableRecognition ? "Voice input is unavailable in this browser. You can type instead." : voiceStatusText()}</span><button class="text-button" id="speaker-toggle" type="button" aria-pressed="${speakerEnabled()}" aria-label="${speakerEnabled() ? "Mute automatic ACC speech" : "Enable automatic ACC speech"}" title="${speakerEnabled() ? "Mute automatic ACC speech" : "Enable automatic ACC speech"}">${speakerEnabled() ? "🔊" : "🔇"}</button><button class="text-button" id="speaker-stop" type="button" ${speechSupported() ? "" : "disabled"}>Stop speaking</button>${latestAssistant ? `<button class="text-button" id="speaker-replay" type="button" ${speechSupported() ? "" : "disabled"}>Replay response</button>` : ""}</div><div id="voice-preview" class="voice-preview" ${voiceState.transcript && voiceState.conversationId === conversation.id ? "" : "hidden"}><strong>Recognized speech</strong><p>${e(voiceState.transcript)}</p><button class="secondary-button" id="voice-send" type="button" ${voiceState.transcript && !controlsDisabled ? "" : "disabled"}>Send spoken turn</button></div><label class="writing-heading" for="conversation-text">Your next thought</label><textarea id="conversation-text" class="brain-dump conversation-input" maxlength="10000" ${controlsDisabled ? "disabled" : ""} placeholder="Keep going in your own words…">${e(draft)}</textarea><div id="conversation-error" class="error-box" role="alert"></div>${buildControls}<div class="form-footer"><p>${buildFooter}</p><div class="form-actions">${buildActions}<button class="primary-button" type="submit" ${controlsDisabled ? "disabled" : ""}>${conversation.status === "thinking" ? "ACC is thinking…" : "Send"} <span class="arrow">↗</span></button></div></div></form>` : ""}</section>${buildWorkspace}`;  $("#conversation-form")?.addEventListener("submit", (event) => sendConversationTurn(conversation, event));
  $("#conversation-text")?.addEventListener("input", (event) => { saveConversationDraft(conversation.id, event.target.value); planConfirmation = null; });
  $("#voice-listen")?.addEventListener("click", () => startVoiceRecognition(conversation));
  $("#voice-send")?.addEventListener("click", () => sendVoiceTranscript(conversation));
  $("#conversation-retry")?.addEventListener("click", () => retryConversation(conversation));
  $("#plan-request")?.addEventListener("click", () => requestPlanConfirmation(conversation));
  $("#plan-send-draft")?.addEventListener("click", () => sendConversationText(conversation, planConfirmation.text, planConfirmation.inputMethod));
  $("#plan-discard-draft")?.addEventListener("click", () => { clearConversationDraft(conversation.id); voiceState.transcript = ""; voiceState.input = "idle"; planConfirmation = { conversationId: conversation.id, stage: "confirm" }; renderConversation(conversation); });
  $("#plan-confirm")?.addEventListener("click", () => createTodaysPlan(conversation));
  $("#plan-keep-talking")?.addEventListener("click", () => { planConfirmation = null; renderConversation(conversation); });
  $("#build-project-request")?.addEventListener("click", () => {
    buildProjectConfirmation = { conversationId: conversation.id };
    renderConversation(conversation, null, "preserve", buildView);
  });
  $("#build-project-cancel")?.addEventListener("click", () => {
    buildProjectConfirmation = null;
    renderConversation(conversation, null, "preserve", buildView);
  });
  $("#build-project-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.busy) return;
    const name = $("#build-project-name").value.trim();
    const description = $("#build-project-description").value.trim();
    if (!name) { $("#build-project-name").focus(); return; }
    state.busy = true;
    const button = $("#build-project-form button[type='submit']");
    button.disabled = true;
    button.textContent = "Creating workspace…";
    try {
      const created = await api("/api/build/projects", { method: "POST", body: JSON.stringify({ conversation_id: conversation.id, name, description }) });
      buildProjectConfirmation = null;
      location.hash = `build/project/${created.id}`;
    } catch (error) {
      $("#build-project-error").textContent = error.message;
      button.disabled = false;
      button.innerHTML = 'Create workspace <span class="arrow">↗</span>';
    } finally { state.busy = false; }
  });
  $("#build-project-settings-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.busy || !project) return;
    state.busy = true;
    const button = $("#build-project-settings-form button");
    button.disabled = true;
    try {
      const updated = await api(`/api/build/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ name: $("#build-project-settings-name").value, description: $("#build-project-settings-description").value, status: $("#build-project-settings-status").value }),
      });
      state.buildProjects = await api("/api/build/projects");
      renderConversation(updated.conversation, null, "preserve", { project: updated, projects: state.buildProjects });
    } catch (error) { toast(error.message); button.disabled = false; }
    finally { state.busy = false; }
  });
  if (!isBuildExploration && isBuildConversation && project?.id) {
    window.ACCBuildGit?.mount({
      host: $("#build-git-connection"), projectId: project.id,
      connection: conversation.git_connection || project.git_connection || {}, request: api, win: window,
      onUpdate: (connection) => { conversation.git_connection = connection; project.git_connection = connection; },
    });
    window.ACCBuildCodex?.mount({
      host: $("#build-codex-connection"), projectId: project.id,
      connection: conversation.codex_connection || project.codex_connection || {}, request: api, win: window,
      onUpdate: (connection) => { conversation.codex_connection = connection; project.codex_connection = connection; },
    });
  }
  $("#speaker-toggle")?.addEventListener("click", () => {
    const enabled = !speakerEnabled();
    setSpeakerEnabled(enabled);
    const action = window.ACCVoiceSelection?.speakerToggleAction?.(enabled, latestAssistant?.text)
      || (!enabled ? "stop" : latestAssistant?.text ? "play-latest" : "enable-only");
    if (action === "stop") stopSpeaking();
    if (action === "play-latest") speakAssistantReply(latestAssistant.text, false);
    updateSpeakerToggle();
  });
  $("#speaker-stop")?.addEventListener("click", stopSpeaking);
  $("#speaker-replay")?.addEventListener("click", () => speakAssistantReply(latestAssistant?.text, false));
  updateVoiceUi();
  window.ACCConversationScroll?.restoreTranscriptScroll($(".conversation-transcript"), priorTranscriptScroll, transcriptIntent);
  if (!failed && conversation.status === "active") $("#conversation-text")?.focus();
}

async function sendConversationText(conversation, text, inputMethod) {
  if (!text.trim() || state.busy) return;
  state.busy = true;
  planConfirmation = null;
  renderConversation({ ...conversation, status: "thinking", turns: [...conversation.turns, { speaker: "user", text }] }, null, "latest-user");
  try {
    const result = await api(`/api/conversations/${conversation.id}/turns`, { method: "POST", body: JSON.stringify({ text, input_method: inputMethod }) });
    clearConversationDraft(conversation.id);
    if (inputMethod === "voice") { voiceState.transcript = ""; voiceState.input = "idle"; }
    renderConversation(result.conversation, result.response, "latest-assistant");
    speakAssistantReply(result.response.reply);
  } catch (error) {
    const updated = await api(`/api/conversations/${conversation.id}`).catch(() => conversation);
    renderConversation(updated);
    $("#conversation-error").textContent = error.message;
  } finally { state.busy = false; }
}

function sendConversationTurn(conversation, event) {
  event.preventDefault();
  return sendConversationText(conversation, $("#conversation-text").value, "text");
}

function sendVoiceTranscript(conversation) {
  if (voiceState.conversationId !== conversation.id) return;
  return sendConversationText(conversation, voiceState.transcript, "voice");
}

async function retryConversation(conversation) {
  if (state.busy) return;
  state.busy = true;
  conversationRetryingId = conversation.id;
  renderConversation({ ...conversation, status: "thinking" }, null, "latest-user");
  try {
    const result = await api(`/api/conversations/${conversation.id}/retry`, { method: "POST", body: "{}" });
    conversationRetryingId = null;
    renderConversation(result.conversation, result.response, "latest-assistant");
    speakAssistantReply(result.response.reply);
  } catch (error) {
    const updated = await api(`/api/conversations/${conversation.id}`).catch(() => conversation);
    conversationRetryingId = null;
    renderConversation(updated);
    $("#conversation-error").textContent = error.message;
  }
  finally { state.busy = false; }
}

function requestPlanConfirmation(conversation) {
  const typedDraft = getConversationDraft(conversation.id).trim();
  const spokenDraft = voiceState.conversationId === conversation.id ? voiceState.transcript.trim() : "";
  const unsent = typedDraft || spokenDraft;
  planConfirmation = unsent
    ? { conversationId: conversation.id, stage: "unsent", text: typedDraft || spokenDraft, inputMethod: typedDraft ? "text" : "voice" }
    : { conversationId: conversation.id, stage: "confirm" };
  renderConversation(conversation);
}

async function createTodaysPlan(conversation) {
  if (state.busy) return;
  state.busy = true;
  const button = $("#plan-confirm");
  button.disabled = true;
  button.textContent = "Creating…";
  try {
    const result = await api(`/api/conversations/${conversation.id}/finalize`, { method: "POST", body: "{}" });
    clearConversationDraft(conversation.id);
    await refreshData();
    location.hash = `session/${result.session.id}`;
  } catch (error) { $("#conversation-error").textContent = error.message; button.disabled = false; button.innerHTML = 'Create plan <span class="arrow">↗</span>'; }
  finally { state.busy = false; }
}

function renderSession(session) {
  state.session = session;
  document.title = `${session.title} · Action Creates Clarity`;
  const clarificationAnswer = session.clarification?.status === "answered" ? `<h3>Your clarification</h3><pre>${e(session.clarification.answer)}</pre>` : "";
  const raw = `<details class="raw-log"><summary>Read your original thoughts <span aria-hidden="true">↗</span></summary><p>Saved ${e(new Date(session.created_at).toLocaleString())}. Your original text cannot be edited or overwritten.</p><pre>${e(session.raw_brain_dump)}</pre>${clarificationAnswer}${session.networking_input ? `<h3>Supplied networking candidates</h3><pre>${e(session.networking_input)}</pre>` : ""}</details>`;
  const modeLabel = session.status === "clarifying" ? "One question before advice" : session.mode === "ai" ? "AI partner" : "Offline preview";
  const intro = `<a class="back-link" href="#history">← All sessions</a><div class="intro-row result-intro"><div><div class="eyebrow">${e(dateLabel(session.date, { weekday: "long", month: "long", day: "numeric" }))}</div><h1>${e(session.title)}</h1></div><a class="secondary-button" href="#today">New session <span aria-hidden="true">+</span></a></div><div class="result-meta"><span>Original thoughts saved</span><span>${e(session.raw_brain_dump.trim().split(/\s+/).length)} words</span><span>${modeLabel}</span><a href="#posts/session/${e(session.id)}">Write / reopen saved drafts ↗</a></div>`;
  if (session.status === "clarifying" && session.clarification?.status === "awaiting_answer") {
    const clarification = session.clarification;
    main.innerHTML = `${intro}${renderUsage(clarification.api_usage)}<section class="section"><div class="reflection-card"><div class="copilot-label"><img src="/icon.svg" alt=""> ACTION CREATES CLARITY <span>· FINDING THE THREAD</span></div><h3>${e(clarification.summary)}</h3><div class="reflection-row challenge"><strong>ONE QUESTION</strong><p>${e(clarification.question)}</p></div><form id="clarification-form"><label class="writing-heading" for="clarification-answer">Your answer</label><textarea id="clarification-answer" class="brain-dump" maxlength="10000" required placeholder="Answer in your own words…"></textarea><div id="clarification-error" class="error-box" role="alert"></div><div class="form-footer"><p>Your answer is saved separately as your own words.</p><button class="primary-button" type="submit">Continue <span class="arrow">↗</span></button></div></form></div></section><div class="section">${raw}</div>`;
    $("#clarification-form").addEventListener("submit", (event) => submitClarification(session, event));
    $("#clarification-answer").focus();
    return;
  }
  if (session.status !== "complete") {
    main.innerHTML = `${intro}<div class="notice success">Your raw thoughts are safely saved. ${session.status === "processing" ? "This session is still processing. Refresh shortly to see the result." : "This session is ready to process."}</div><button class="primary-button" id="retry-button">${session.status === "processing" ? "Check progress" : "Process saved session"} ↗</button><div id="retry-error" class="error-box" role="alert"></div><div class="section">${raw}</div>`;
    $("#retry-button").addEventListener("click", () => resumeSession(session));
    return;
  }
  const reflection = session.ai_response;
  const reflectionLabels = { learned: "What I learned", changed: "What changed", tension: "The tension to notice", evidence: "Conviction & evidence", challenge: "The push toward action" };
  const action = session.build_action;
  const learn = renderLearnForSession(session.learn, session.id, session.learn_refresh);
  const people = renderPeople(session);
  main.innerHTML = `${intro}<div class="notice ${session.mode === "ai" ? "success" : ""}">${e(session.notice)}</div>
    ${renderUsage(session.api_usage)}${raw}<div class="result-nav"><a href="#reflection" data-scroll="reflection">01 Reflection</a><a href="#posts" data-scroll="posts">02 Your words, in public</a><a href="#learn" data-scroll="learn">03 Learn</a><a href="#people" data-scroll="people">04 People</a><a href="#build" data-scroll="build">05 Build something</a></div>
    <section class="section" id="reflection">${sectionHeading("01", "A conversation that moves you.")}<div class="reflection-card"><div class="copilot-label"><img src="/icon.svg" alt=""> ACTION CREATES CLARITY <span>· ${session.mode === "ai" ? "YOUR THINKING PARTNER" : "OFFLINE PREVIEW"}</span></div><h3>${e(reflection.headline)}</h3>${Object.entries(reflectionLabels).map(([key, label]) => `<div class="reflection-row ${key === "challenge" ? "challenge" : ""}"><strong>${label}</strong><p>${e(reflection[key])}</p></div>`).join("")}</div><p class="memory-summary">◈ ${session.memory_updates.length} memory entries linked to this session. <a href="#memory">Open memory</a> · Context: ${session.context_snapshot?.recent_sessions.length || 0} prior sessions.</p></section>
    <section class="section" id="posts">${sectionHeading("02", "Your words, in public.", "3 X post candidates")}<div class="post-grid">${session.posts.map((post, index) => `<article class="post-card"><div class="post-top"><span>CANDIDATE 0${index + 1}</span><span class="x-mark" aria-label="X">𝕏</span></div><p class="post-text">${e(post.text)}</p><details><summary>Why this post · source</summary><p>${e(post.rationale)}</p><blockquote class="source-quote">${e(post.source_quote)}</blockquote></details><div class="post-actions"><select aria-label="Status for post ${index + 1}" data-post-status="${e(post.id)}">${["draft", "selected", "published"].map((status) => `<option value="${status}" ${post.status === status ? "selected" : ""}>${status[0].toUpperCase() + status.slice(1)}</option>`).join("")}</select><button class="text-button" data-copy="${e(post.id)}">Copy <span aria-hidden="true">⧉</span></button></div></article>`).join("")}</div><p class="small-copy">Marking a post as published records your progress here. Publish it yourself on X.</p></section>
    ${learn}
    ${people}
    <section class="section" id="build">${sectionHeading("05", "Make one useful thing.", "TODAY’S BUILD")}<div class="build-card"><span class="side-label">ONE ACTION. SOMETHING REAL.</span><h3>${e(action.action)}</h3><p>${e(action.reasoning)}</p><div class="done-when"><strong>YOU'RE DONE WHEN</strong>${e(action.done_when)}</div><button class="build-button ${action.status === "done" ? "done" : ""}" id="build-status">${action.status === "done" ? "✓ Built it · mark incomplete" : "○ Mark as built"}</button></div></section>`;
  document.querySelectorAll("[data-scroll]").forEach((link) => link.addEventListener("click", (event) => { event.preventDefault(); document.getElementById(link.dataset.scroll).scrollIntoView({ behavior: "smooth" }); }));
  bindLearnActions();
  bindPeopleActions(session);
  document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
    const post = session.posts.find((p) => p.id === button.dataset.copy);
    try { await navigator.clipboard.writeText(post.text); toast("Post copied. Make it yours before publishing."); }
    catch { toast("Clipboard unavailable. Select the post text and copy it manually."); }
  }));
  document.querySelectorAll("[data-post-status]").forEach((select) => select.addEventListener("change", async () => {
    const post = session.posts.find((p) => p.id === select.dataset.postStatus);
    const oldStatus = post.status;
    select.disabled = true;
    try { await api(`/api/posts/${post.id}`, { method: "PATCH", body: JSON.stringify({ status: select.value }) }); post.status = select.value; toast("Post status saved."); }
    catch (error) { select.value = oldStatus; toast(error.message); }
    finally { select.disabled = false; }
  }));
  $("#build-status").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const status = action.status === "done" ? "todo" : "done";
    try { await api(`/api/actions/${action.id}`, { method: "PATCH", body: JSON.stringify({ status }) }); action.status = status; button.textContent = status === "done" ? "✓ Built it · mark incomplete" : "○ Mark as built"; button.classList.toggle("done", status === "done"); toast(status === "done" ? "One useful thing built. That's evidence." : "Build action reopened."); }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  });
}

async function resumeSession(session) {
  const button = $("#retry-button");
  button.disabled = true;
  state.busy = true;
  button.textContent = "Processing saved thoughts…";
  try {
    const result = session.status === "processing" ? await api(`/api/sessions/${session.id}`) : await api(`/api/sessions/${session.id}/process`, { method: "POST", body: "{}" });
    await refreshData();
    if (location.hash === `#session/${session.id}`) renderSession(result);
  } catch (error) {
    if ($("#retry-error")) $("#retry-error").textContent = error.message;
    button.disabled = false;
    button.textContent = "Try processing again";
  } finally { state.busy = false; }
}

async function submitClarification(session, event) {
  event.preventDefault();
  if (state.busy) return;
  const answer = $("#clarification-answer").value;
  if (!answer.trim()) { $("#clarification-answer").focus(); return; }
  state.busy = true;
  const button = $("#clarification-form button");
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span> Saving your answer…';
  try {
    await api(`/api/sessions/${session.id}/clarification`, { method: "POST", body: JSON.stringify({ answer }) });
    button.innerHTML = '<span class="spinner"></span> Continuing the conversation…';
    const result = await api(`/api/sessions/${session.id}/process`, { method: "POST", body: "{}" });
    await refreshData();
    renderSession(result);
  } catch (error) {
    $("#clarification-error").textContent = error.message;
    button.disabled = false;
    button.innerHTML = 'Continue <span class="arrow">↗</span>';
  } finally { state.busy = false; }
}

async function discussLearn(recommendationId) {
  if (state.busy) return;
  state.busy = true;
  try {
    const conversation = await api(`/api/learn/${recommendationId}/discuss`, { method: "POST", body: "{}" });
    location.hash = `conversation/${conversation.id}`;
  } catch (error) { toast(error.message); }
  finally { state.busy = false; }
}

async function retryLearn(runId, button) {
  if (state.busy) return;
  state.busy = true;
  const panel = button.closest("[data-learn-retry-panel]");
  const status = panel?.querySelector("[data-learn-retry-status]");
  const errorBox = panel?.querySelector("[data-learn-retry-error]");
  const originalHtml = button.innerHTML;
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span> Looking for cited sources…';
  if (status) status.textContent = "ACC is searching the web for cited sources…";
  if (errorBox) errorBox.textContent = "";
  try {
    const result = await api(`/api/learn/${runId}/retry`, { method: "POST", body: "{}" });
    await refreshData();
    await route();
    if (result.status !== "complete") toast("Learn finished without a usable cited source. The reason is shown below.");
  } catch (error) {
    if (status) status.textContent = "";
    if (errorBox) errorBox.textContent = error.message;
    button.disabled = false;
    button.innerHTML = originalHtml;
  }
  finally { state.busy = false; }
}

function learnRecommendationCards(recommendations) {
  return recommendations.map((item) => `<article class="learn-card"><span class="side-label">${e(item.item_type)} · ${e(item.publisher)}${item.published_date ? ` · ${e(item.published_date)}` : ""}</span><h3>${e(item.title)}</h3><p><strong>Why ACC surfaced this</strong>${e(item.why_this_matters_now)}</p><p><strong>What to take from it</strong>${e(item.takeaway)}</p><p><strong>Connection</strong>${e(item.connection_to_user)}</p><p class="learn-question">${e(item.question_to_consider)}</p><div class="form-actions"><a class="secondary-button" href="${e(item.source_url)}" target="_blank" rel="noopener noreferrer">Open source ↗</a><a class="text-button" href="#learn/reading/new?recommendation=${encodeURIComponent(item.id)}">Start reading</a><button class="text-button" data-learn-discuss="${e(item.id)}">Discuss with ACC</button></div><p class="small-copy">Source: <a href="${e(item.source_url)}" target="_blank" rel="noopener noreferrer">${e(item.source_title)}</a></p></article>`).join("");
}

function learnRefreshButton(sessionId, label = "Refresh Learn") {
  return sessionId ? `<button class="secondary-button" data-learn-refresh="${e(sessionId)}">${label}</button>` : "";
}

function learnRefreshNotice(refresh) {
  if (!refresh || refresh.status === "complete" || refresh.status === "processing") return "";
  const label = refresh.status === "empty" ? "No stronger replacement surfaced." : "Learn refresh could not complete.";
  return `<div class="notice learn-refresh-notice" data-learn-refresh-panel><strong>${label}</strong><p>The existing cited sources are still shown. ${e(refresh.notice || "Try again when you are ready.")}</p></div>`;
}

function renderLearnForSession(run, sessionId = "", refresh = null) {
  const heading = sectionHeading("03", "Learn from the outside world.", run?.status === "complete" ? `${run.recommendations.length} source${run.recommendations.length === 1 ? "" : "s"}` : "");
  const actions = !run || run.status === "complete" ? `<div class="learn-session-actions">${learnRefreshButton(sessionId)}<p class="small-copy" data-learn-refresh-status role="status" aria-live="polite"></p><div class="error-box" data-learn-refresh-error role="alert"></div></div>` : "";
  if (!run) return `<section class="section" id="learn"><div class="learn-session-heading">${heading}${actions}</div><p class="notice">${refresh ? "Learn refresh was unavailable; no earlier cited sources were changed." : "This earlier session has no Learn result."}</p>${learnRefreshNotice(refresh)}</section>`;
  if (run.status === "failed") return `<section class="section" id="learn"><div class="learn-session-heading">${heading}${actions}</div><div class="notice" data-learn-retry-panel><strong>Learn was unavailable for this session.</strong><p>${e(run.notice)}</p><p class="small-copy" data-learn-retry-status role="status" aria-live="polite"></p><div class="error-box" data-learn-retry-error role="alert"></div><button class="secondary-button" data-learn-retry="${e(run.id)}">Try Learn again</button></div></section>`;
  if (run.status === "empty") return `<section class="section" id="learn"><div class="learn-session-heading">${heading}${actions}</div><div class="notice" data-learn-retry-panel><strong>No source surfaced this time.</strong><p>${e(run.notice)}</p><p class="small-copy" data-learn-retry-status role="status" aria-live="polite"></p><div class="error-box" data-learn-retry-error role="alert"></div><button class="secondary-button" data-learn-retry="${e(run.id)}">Try Learn again</button></div></section>`;
  return `<section class="section" id="learn"><div class="learn-session-heading">${heading}${actions}</div>${learnRefreshNotice(refresh)}<p class="memory-summary">ACC looked outward after this conversation. These are external references, not your stored beliefs.</p><div class="learn-list">${learnRecommendationCards(run.recommendations)}</div></section>`;
}

function replaceSessionLearn(session) {
  const current = document.getElementById("learn");
  if (!current) return;
  const template = document.createElement("template");
  template.innerHTML = renderLearnForSession(session.learn, session.id, session.learn_refresh).trim();
  current.replaceWith(template.content.firstElementChild);
  bindLearnActions();
}

async function refreshSessionLearn(sessionId, button) {
  if (state.busy) return;
  const section = button.closest("#learn");
  const status = section?.querySelector("[data-learn-refresh-status]");
  const errorBox = section?.querySelector("[data-learn-refresh-error]");
  const originalHtml = button.innerHTML;
  const scroll = window.ACCLearnRefresh?.capturePageScroll(window) || { x: window.scrollX, y: window.scrollY };
  state.busy = true;
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span> Searching again…';
  if (status) status.textContent = "ACC is searching again for cited sources…";
  if (errorBox) errorBox.textContent = "";
  try {
    const refreshed = await api(`/api/sessions/${sessionId}/learn/refresh`, { method: "POST", body: "{}" });
    if (state.session?.id === sessionId) {
      state.session.learn = refreshed.learn;
      state.session.learn_refresh = refreshed.refresh;
      state.learn = state.learn.filter((run) => run.session_id !== sessionId);
      if (refreshed.learn) state.learn.unshift(refreshed.learn);
      replaceSessionLearn(state.session);
    }
  } catch (error) {
    if (status) status.textContent = "";
    if (errorBox) errorBox.textContent = error.message;
    button.disabled = false;
    button.innerHTML = originalHtml;
  } finally {
    if (window.ACCLearnRefresh?.restorePageScroll) window.ACCLearnRefresh.restorePageScroll(window, scroll);
    else window.scrollTo(scroll.x, scroll.y);
    state.busy = false;
  }
}

function bindLearnActions() {
  if(state.nativeCapabilities?.owner_routing){document.querySelectorAll("[data-learn-discuss],[data-learn-retry],[data-learn-refresh]").forEach(button=>{button.disabled=true;button.title="Provider actions are disabled in private mode.";});return;}
  document.querySelectorAll("[data-learn-discuss]").forEach((button) => button.addEventListener("click", () => discussLearn(button.dataset.learnDiscuss)));
  document.querySelectorAll("[data-learn-retry]").forEach((button) => button.addEventListener("click", () => retryLearn(button.dataset.learnRetry, button)));
  document.querySelectorAll("[data-learn-refresh]").forEach((button) => button.addEventListener("click", () => refreshSessionLearn(button.dataset.learnRefresh, button)));
}

function renderLearn() {
  const grouped = Object.groupBy(state.learn, (run) => run.session_date || run.created_at.slice(0, 10));
  const history = Object.entries(grouped).map(([day, runs]) => `<section class="learn-day"><h2>${e(dateLabel(day, { weekday: "long", month: "long", day: "numeric" }))}</h2>${runs.map((run) => {
    if (run.status === "failed") return `<article class="learn-run notice" data-learn-retry-panel><strong>Learn was unavailable.</strong><p>${e(run.notice)}</p><p class="small-copy" data-learn-retry-status role="status" aria-live="polite"></p><div class="error-box" data-learn-retry-error role="alert"></div><button class="secondary-button" data-learn-retry="${e(run.id)}">Try again</button></article>`;
    if (run.status === "empty") return `<article class="learn-run notice" data-learn-retry-panel><strong>No source surfaced this time.</strong><p>${e(run.notice)}</p><p class="small-copy" data-learn-retry-status role="status" aria-live="polite"></p><div class="error-box" data-learn-retry-error role="alert"></div><button class="secondary-button" data-learn-retry="${e(run.id)}">Try again</button></article>`;
    return `<section class="learn-run">${sectionHeading("↗", run.topic || "Worth your attention now", `${run.recommendations.length} source${run.recommendations.length === 1 ? "" : "s"}`)}${learnRecommendationCards(run.recommendations)}</section>`;
  }).join("")}</section>`).join("");
  main.innerHTML = `<div class="intro"><div class="eyebrow">LEARN FROM THE OUTSIDE WORLD</div><h1>Learn, explore possibilities, and pick up where you left off.</h1><p>Keep your sources, confirmed reading positions, notes and questions. Existing cited recommendations remain below.</p></div><section class="reading-panel"><h2>Learn from your current direction</h2><p>Identify missing knowledge, choose attributable resources, and investigate real-world applications without inventing earnings or creating projects automatically.</p><a class="secondary-button" href="#learn/context">Start or continue contextual LEARN ↗</a></section><section class="reading-panel" data-reading-summary><h2>Your reading</h2><a class="secondary-button" href="#learn/reading">Start or continue reading ↗</a></section><div class="learn-list">${history || `<div class="empty-state"><span class="empty-symbol">↗</span><h2>Nothing surfaced yet.</h2><p>Learning recommendations will appear here after you create a daily plan.</p><a class="secondary-button" href="#today">Start a conversation ↗</a></div>`}</div>`;
  bindLearnActions();
  const readingSummary = main.querySelector("[data-reading-summary]");
  window.ACCReading?.mountSummary({ host: readingSummary, request: api, isCurrent: () => main.querySelector("[data-reading-summary]") === readingSummary });
}

function renderHistory() {
  main.innerHTML = `<div class="intro"><div class="eyebrow">THE THREAD SO FAR</div><h1>Your thinking has a history.</h1><p>Every original thought. Every step forward. Pick up where you left off.</p></div><div class="search-row"><input id="history-search" class="search-input" type="search" aria-label="Search sessions by title, date or opening text" placeholder="Search by title, date or opening words…"></div><div id="history-results"></div>`;
  function show(filter = "") {
    const matches = state.sessions.filter((s) => `${s.title} ${s.date} ${s.excerpt}`.toLowerCase().includes(filter.toLowerCase()));
    $("#history-results").innerHTML = matches.length ? `<div class="history-list">${matches.map((s) => `<a class="history-item" href="#session/${e(s.id)}"><div class="history-date">${e(dateLabel(s.date, { month: "short" }).toUpperCase())}<strong>${e(Number(s.date.slice(-2)))}</strong>${e(s.date.slice(0, 4))}</div><div><h3>${e(s.title)}</h3><p>${e(s.excerpt)}${s.excerpt.length >= 160 ? "…" : ""}</p></div><span class="badge ${s.mode !== "ai" ? "offline" : ""}">${s.status !== "complete" ? "Saved · awaiting output" : s.mode === "ai" ? "AI session ↗" : "Offline preview ↗"}</span></a>`).join("")}</div>` : `<div class="empty-state"><span class="empty-symbol">◷</span><h2>${filter ? "No matching sessions." : "This is where the thread begins."}</h2><p>${filter ? "Try a date, session title, or word from the opening text." : "Save your first daily session. Your words and everything they lead to will be here when you return."}</p>${filter ? "" : '<a class="secondary-button" href="#today">Start a session ↗</a>'}</div>`;
  }
  $("#history-search").addEventListener("input", (event) => show(event.target.value));
  show();
  if (state.nativeCapabilities?.native_brain_dump && window.ACCNativeBrainDump) {
    main.insertAdjacentHTML("beforeend", '<section id="native-history"></section>');
    window.ACCNativeBrainDump.mountHistory($("#native-history"),api);
  }
}

function renderMemory() {
  main.innerHTML = `<div class="intro"><div class="eyebrow">CONTEXT THAT COMES WITH YOU</div><h1>A little more understood.</h1><p>Your direction can change. The conversation should remember how you got here.</p></div><div class="memory-tabs" role="group" aria-label="Memory type"><button data-memory-tab="person" class="${state.memoryTab === "person" ? "active" : ""}" aria-pressed="${state.memoryTab === "person"}">You, the person <span>· ${state.memory.person.length}</span></button><button data-memory-tab="business" class="${state.memoryTab === "business" ? "active" : ""}" aria-pressed="${state.memoryTab === "business"}">What you're building <span>· ${state.memory.business.length}</span></button></div><div id="memory-content"></div><p class="memory-helper">Memory is extracted from your words, with source sessions attached. New statements are added; earlier beliefs are retained. Offline entries are quoted excerpts, and all entries remain self-reported context.</p>`;
  const entries = state.memory[state.memoryTab];
  const groups = Object.groupBy(entries, (m) => m.category);
  $("#memory-content").innerHTML = entries.length ? Object.entries(groups).map(([category, facts]) => `<section class="memory-group"><h3>${e(category)}</h3>${facts.map((fact) => `<article class="memory-fact"><p>${e(fact.text)}</p><details><summary>${e((fact.evidence_type || "unclassified").replaceAll("_", " "))} · ${fact.sources.length} source session${fact.sources.length === 1 ? "" : "s"} · ${e(dateLabel(fact.sources[0].date))} · ${fact.sources[0].mode === "ai" ? "AI extraction" : "Offline excerpt"}</summary>${fact.sources.map((source) => `<blockquote class="source-quote">${e(source.quote)}</blockquote><a class="source-link" href="#session/${e(source.session_id)}">${e(dateLabel(source.date))} — ${e(source.title)} ↗</a>`).join("")}</details></article>`).join("")}</section>`).join("") : `<div class="empty-state"><span class="empty-symbol">◈</span><h2>Let's get to know the real picture.</h2><p>Durable ${state.memoryTab === "person" ? "goals, curiosities and personal patterns" : "decisions, experiments and business direction"} from your sessions will appear here, with a link to the words they came from.</p><a class="secondary-button" href="#today">Start a session ↗</a></div>`;
  document.querySelectorAll("[data-memory-tab]").forEach((button) => button.addEventListener("click", () => { state.memoryTab = button.dataset.memoryTab; renderMemory(); }));
}

async function renderBuildHome() {
  if(state.nativeCapabilities?.owner_routing){const projects=await api("/api/build/projects");window.ACCStorageOwners.buildList(main,projects);return;}

  main.innerHTML = `<div class="loading-state">Opening your BUILD workspace…</div>`;
  const [projects, conversation] = await Promise.all([
    api("/api/build/projects"),
    api("/api/build/explorations", { method: "POST", body: "{}" }),
  ]);
  state.buildProjects = projects;
  renderConversation(conversation, null, "preserve", { projects });
}

async function renderBuildProject(projectId) {
  main.innerHTML = `<div class="loading-state">Opening project workspace…</div>`;
  const [project, projects] = await Promise.all([
    api(`/api/build/projects/${encodeURIComponent(projectId)}`),
    api("/api/build/projects"),
  ]);
  if(state.nativeCapabilities?.owner_routing){
    main.innerHTML=window.ACCStorageOwners.buildContinuityHtml(project);
    if(project.conversation){
      const transcript={innerHTML:""};window.ACCStorageOwners.readOnlyConversation(transcript,project.conversation);
      main.insertAdjacentHTML("beforeend",'<details><summary>Read the saved project conversation</summary>'+transcript.innerHTML+'</details>');
    }
    main.insertAdjacentHTML("beforeend",'<p><a href="#learn/context/from/build/'+encodeURIComponent(project.id)+'">Explore this direction in LEARN</a> · Separate local source permission and an approved storage destination are required.</p>');
    return;
  }
  if (!project.conversation) throw new Error("This project does not have a saved conversation.");
  state.buildProjects = projects;
  renderConversation(project.conversation, null, "preserve", { project, projects });
}

async function route(options = {}) {
  if(window.ACCTodayMarketing?.isPending())return false;
  if(window.ACCTodayConversation?.isPending())return false;
  window.ACCTodayConversation?.stop();
  window.ACCTodayMarketing?.stop();
  if (window.ACCDevelopmentHandoffs?.canLeave && !window.ACCDevelopmentHandoffs.canLeave()) return false;
  if (window.ACCProjectContext?.canLeave && !window.ACCProjectContext.canLeave()) return false;
  if (window.ACCContextLearn?.canLeave && !window.ACCContextLearn.canLeave()) return false;
  if (window.ACCNativeBrainDump?.canLeave && !window.ACCNativeBrainDump.canLeave()) return false;
  if (window.ACCReading?.canLeave && !window.ACCReading.canLeave()) return false;
  if (window.ACCNewsletter?.canLeave && !window.ACCNewsletter.canLeave()) return false;
  if (window.ACCConversationPosts?.canLeave && !window.ACCConversationPosts.canLeave()) return false;
  const version = ++routeVersion;
  const preserveWriting = options.preserveWriting === true;
  const path = preserveWriting ? options.path : location.hash.slice(1) || "today";
  const view = path.startsWith("learn/") ? "learn" : path === "posts" || path.startsWith("posts/") ? "posts" : path === "build" || path.startsWith("build/project/") ? "build" : path.startsWith("session/") ? "history" : path.startsWith("conversation/") ? "today" : ["today", "history", "learn", "memory"].includes(path) ? path : "today";
  if (!preserveWriting) window.ACCPosts.release();
  setNavigation(view);
  document.title = "Action Creates Clarity";
  try {
    if (await refreshData() === false) return false;
    if (version !== routeVersion) return false;
    if (path === "project-context") {
      if(!state.nativeCapabilities?.project_context_connected)throw new Error("Project connectors are not enabled for this owner. Your saved Brain Dumps and other workspaces remain available.");
      if(!window.ACCProjectContext)await import("/project-context.js");
      if(version!==routeVersion)return false;
      await window.ACCProjectContext.mount({host:main,request:api,isCurrent:()=>version===routeVersion,ownerScope:state.nativeCapabilities.storage_owner});
    } else if (path === "posts" && state.nativeCapabilities?.owner_routing && state.nativeCapabilities.writing_workspace !== "full") {
      if(state.nativeCapabilities.writing_workspace === "history")main.innerHTML=window.ACCPosts.historyHtml([{title:"Saved writing",drafts:await api("/api/writing")}]);
      else main.innerHTML='<h1>Your Writing Voice</h1><p>Writing storage is not installed for this selected owner. Existing records were not copied or migrated.</p>';
    } else if (path === "posts") {
      if (window.ACCConversationPosts) await window.ACCConversationPosts.mountHome({ host: main, sessions: state.sessions, request: api, capabilities: state.nativeCapabilities, navigate: (hash) => { location.hash = hash; }, isCurrent: () => version === routeVersion });
      else window.ACCPosts.mountIndex({ host: main, sessions: state.sessions, navigate: (hash) => { location.hash = hash; } });
    } else if (/^brain-dump\/[A-Za-z0-9_-]{1,80}\/codex-task$/.test(path)) {
      if(!state.nativeCapabilities?.development_handoffs)throw new Error("Development handoffs need separate activation for this workspace.");
      if(!window.ACCDevelopmentHandoffs)await import("/development-handoffs.js");
      const conversation=await api("/api/brain-dump/threads/"+encodeURIComponent(path.split("/")[1]));
      if(version===routeVersion)await window.ACCDevelopmentHandoffs.mount({host:main,conversation,request:api,
        ownerScope:state.nativeCapabilities.storage_owner,isCurrent:()=>version===routeVersion,
        navigate:async hash=>{location.hash=hash;}});
    } else if (path.startsWith("brain-dump/") && window.ACCNativeBrainDump) {
      if (!state.nativeCapabilities?.native_brain_dump) throw new Error("Native V2 storage is not enabled. Existing histories were not changed.");
      const conversation = await api("/api/brain-dump/threads/" + encodeURIComponent(path.split("/")[1]));
      if(version===routeVersion && state.nativeCapabilities.owner_routing && !state.nativeCapabilities.native_write){window.ACCStorageOwners.readOnlyConversation(main,conversation);return true;}
      if (version === routeVersion) window.ACCNativeBrainDump.mount({host:main,conversation,request:api,
        navigate:async hash=>{ history.replaceState(null,"","#"+hash); return route(); },
        isCurrent:()=>version===routeVersion,writing:state.nativeCapabilities.native_same_store_writing,
        nativeAI:state.nativeCapabilities.native_ai || null,developmentHandoffs:state.nativeCapabilities.development_handoffs===true,
        ownerScope:state.nativeCapabilities.owner_routing?state.nativeCapabilities.storage_owner:""});
    } else if (path === "posts/newsletter" && window.ACCNewsletter) {
      await window.ACCNewsletter.mountPage({ host: main, request: api, capabilities: state.nativeCapabilities, isCurrent: () => version === routeVersion });
    } else if (path.startsWith("posts/long/") && window.ACCConversationPosts) {
      await window.ACCConversationPosts.mountSource({ host: main, id: path.split("/")[2], request: api, format: "long", capabilities: state.nativeCapabilities, isCurrent: () => version === routeVersion });
    } else if (path.startsWith("posts/brain-dump/") && window.ACCConversationPosts) {
      await window.ACCConversationPosts.mountSource({ host: main, id: path.split("/")[2], request: api, capabilities: state.nativeCapabilities, isCurrent: () => version === routeVersion });
    } else if (path === "posts/history") {
      const groups = window.ACCConversationPosts ? [{ title: "Saved writing", drafts: await api("/api/writing") }] : await Promise.all(state.sessions.map(async (session) => ({ ...session, drafts: await api(`/api/sessions/${encodeURIComponent(session.id)}/writing`) })));
      if (version === routeVersion) main.innerHTML = window.ACCPosts.historyHtml(groups);
    } else if (path.startsWith("posts/session/")) {
      const sessionId = encodeURIComponent(path.split("/")[2]);
      const [session, drafts] = await Promise.all([api(`/api/sessions/${sessionId}`), api(`/api/sessions/${sessionId}/writing`)]);
      if (version === routeVersion) window.ACCPosts.mountSession({ host: main, session, sessions: state.sessions, drafts, request: api, navigate: (hash) => { location.hash = hash; } });
    } else if (path.startsWith("posts/draft/")) {
      const draft = await api(`/api/writing/${encodeURIComponent(path.split("/")[2])}`);
      if (version !== routeVersion || (preserveWriting && !options.canLeave())) return false;
      if(state.nativeCapabilities?.owner_routing&&!state.nativeCapabilities.writing_write){
        main.innerHTML='<h1>Saved writing · read only</h1><pre>'+e(draft.text)+'</pre><p>Source: '+e(draft.session_id||draft.conversation_id)+'</p>';return true;
      }
      window.ACCPosts.mountEditor({ host: main, draft, request: api, navigate: (nextPath, canLeave) => route({ path: nextPath, preserveWriting: true, canLeave }), clipboard: navigator.clipboard });
      // Commit the URL only once the destination has mounted. Failed loads leave
      // the original URL/editor available, including its pending/dirty guards.
      if (preserveWriting) window.history.pushState(null, "", `#${path}`);
    } else if (path.startsWith("learn/context")) {
      if(!state.nativeCapabilities?.contextual_learn || (state.nativeCapabilities.owner_routing&&!state.nativeCapabilities.contextual_learn_write)) {
        main.innerHTML='<h1>Contextual LEARN</h1><p>Knowledge-gap learning and real-world opportunity discovery need separately approved storage and local write access for this owner. No sources were imported or permissions changed.</p><a href="#learn">Existing LEARN history and reading</a>';
      } else {
        if(!window.ACCContextLearn)await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src="/contextual-learn.js";script.onload=resolve;script.onerror=()=>reject(new Error("Contextual LEARN code is not available on this host."));document.head.appendChild(script);});
        if(version===routeVersion)await window.ACCContextLearn.mountPage({host:main,path,request:api,capabilities:state.nativeCapabilities,navigate:async hash=>{history.replaceState(null,"","#"+hash);return route();},isCurrent:()=>version===routeVersion});
      }
    } else if (path.startsWith("learn/reading")) {
      if (!window.ACCReading) throw new Error("Reading history is unavailable on this host. The local LEARN reading module must be enabled; shared Brain Dump integration is not enabled here.");
      await window.ACCReading.mountPage({ host: main, path, request: api, navigate: hash => { location.hash = hash; }, isCurrent: () => version === routeVersion });
    } else if (path === "build") {
      await renderBuildHome();
    } else if (path.startsWith("build/project/")) {
      await renderBuildProject(path.split("/")[2]);
    } else if (path.startsWith("conversation/")) {
      const conversation = await api(`/api/conversations/${encodeURIComponent(path.split("/")[1])}`);
      if (version === routeVersion) {
        if(conversation.private_read_only)window.ACCStorageOwners.readOnlyConversation(main,conversation);
        else renderConversation(conversation);
      }
    } else if (path.startsWith("session/")) {
      const session = await api(`/api/sessions/${encodeURIComponent(path.split("/")[1])}`);
      if (version === routeVersion) {
        renderSession(session);
        if(state.nativeCapabilities?.owner_routing)main.querySelectorAll("input,textarea,select,button").forEach(node=>{node.disabled=true;node.title="Saved history is read only in this private mode.";});
      }
    } else if (view === "history") renderHistory();
    else if (view === "learn") renderLearn();
    else if (view === "memory") renderMemory();
    else renderToday();
    window.scrollTo(0, 0);
    return true;
  } catch (error) {
    if (preserveWriting) throw error;
    if (version === routeVersion) main.innerHTML = `<div class="empty-state"><h2>Couldn't open this page.</h2><p>${e(error.message)}</p><a class="secondary-button" href="#today">Back to today</a><button class="secondary-button" id="reload-button">Try again</button></div>`;
    $("#reload-button")?.addEventListener("click", () => location.reload());
  }
}

$("#export-button").addEventListener("click", async () => {
  try {
    const data = await api("/api/export");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `action-creates-clarity-${localDate()}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(data.scope === "selected-storage-owner" ? "Selected owner exported. Other stores were not included." : "Saved records exported.");
  } catch (error) { toast(error.message); }
});

window.addEventListener("hashchange", route);
window.addEventListener("beforeunload", (event) => { if (state.busy || window.ACCContextLearn?.isPending() || window.ACCContextLearn?.isDirty() || window.ACCNativeBrainDump?.isPending() || window.ACCNativeBrainDump?.isDirty() || window.ACCReading?.isPending() || window.ACCReading?.isDirty() || window.ACCNewsletter?.isPending() || window.ACCNewsletter?.isDirty() || window.ACCPosts.hasUnsavedChanges() || window.ACCPosts.isPending() || window.ACCShortPosts?.isPending() || window.ACCConversationPosts?.isDirty() || window.ACCConversationPosts?.isPending()) { event.preventDefault(); event.returnValue = ""; } });

async function init() {
  try { state.config = await api("/api/config"); await route(); }
  catch (error) { main.innerHTML = `<div class="empty-state"><h2>Your local server isn't responding.</h2><p>${e(error.message)}</p><p>Use your approved private startup command, then refresh this page.</p></div>`; }
}
init();
