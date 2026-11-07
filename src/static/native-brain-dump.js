"use strict";
(function (root) {
  const core = root.ACCBrainDump || (typeof require === "function" ? require("./brain-dump.js") : null);
  const scrolling = root.ACCConversationScroll || (typeof require === 'function' ? require('./conversation-scroll.js') : {});
  const drafts = new Map();
  let active = null;
  const key = (id) => "acc-conversation-draft-v1:" + id;
  function read(storage, id, scope="") {
    const cache=scope+"|"+id;
    if (drafts.has(cache)) return drafts.get(cache);
    try { return storage.getItem(key(id)) || ""; } catch { return ""; }
  }
  function keep(storage, id, text, scope="") {
    drafts.set(scope+"|"+id, text);
    try { storage.setItem(key(id), text); return true; } catch { return false; }
  }
  function scopedStorage(storage,owner) {
    if(!owner)return storage;
    const prefix="acc-storage-owner:"+encodeURIComponent(owner)+":";
    const keys=()=>{const result=[];for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(prefix))result.push(k);}return result;};
    return {get length(){return keys().length;},key:i=>keys()[i]?.slice(prefix.length),
      getItem:k=>storage.getItem(prefix+k),setItem:(k,v)=>storage.setItem(prefix+k,v),removeItem:k=>storage.removeItem(prefix+k)};
  }
  function mount({host, conversation, request, navigate, isCurrent = () => true, storage = root.localStorage, writing = false, ownerScope="", nativeAI=null, developmentHandoffs=false}) {
    storage=scopedStorage(storage,ownerScope);
    if (!core.isThread(conversation)) throw new Error("A native V2 conversation is required.");
    let view = conversation, draft = read(storage, view.id, ownerScope), busy = false, leaving = false, uncertain = false, message = "";
    let ai = nativeAI, aiPreview = null, staleTicket = null, includeProject = false, includeResearch = false;
    let notionLogin = null;
    let progressTimer=null,progressStarted=0,progressStage="",progressLoading=false;
    function endProgress(){if(progressTimer!==null)root.clearInterval(progressTimer);progressTimer=null;}
    function startProgress(stage){
      endProgress();progressStage=stage;progressStarted=Date.now();
      progressTimer=root.setInterval?.(async()=>{
        if(!current()||!busy){endProgress();return;}
        const node=q("conversation-error");if(node)node.textContent=progressStage+" "+Math.floor((Date.now()-progressStarted)/1000)+"s";
        if(stage!=="ACC is replying…"||progressLoading)return;
        progressLoading=true;
        try{
          const result=await request(base+"/ai"),progress=result.status?.reply_progress;
          if(!current()||!busy||!progress?.text)return;
          let preview=q("acc-live-reply");
          if(!preview){const transcript=host.querySelector(".conversation-transcript");if(!transcript)return;transcript.insertAdjacentHTML("beforeend",'<article id="acc-live-reply" class="conversation-turn assistant"><span>ACC · replying</span><p></p><small>Generating; not saved yet.</small></article>');preview=q("acc-live-reply");}
          const feed=q("brain-dump-feed"),before=scrolling.captureChatScroll?.(feed);preview.querySelector("p").textContent=progress.text;scrolling.restoreChatScroll?.(feed,before);
        }catch{/* Status failure never resubmits the AI request. */}finally{progressLoading=false;}
      },1000);
    }
    const imageKey='acc-image-draft-v1:'+view.id;
    let images=[],imageBusy=false;
    try {images=JSON.parse(storage.getItem(imageKey)||'[]');if(!Array.isArray(images))images=[];images=images.slice(0,3).filter(image=>image&&typeof image.name==='string'&&image.name.length<=120&&typeof image.data_url==='string'&&image.data_url.length<=175000&&/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image.data_url));}catch{}
    function keepImages(){try{storage.setItem(imageKey,JSON.stringify(images));}catch{message='Keep this page open to retain your screenshot draft.';}}
    async function attach(files){
      if(busy || imageBusy || leaving)return;
      capture();imageBusy=true;update();
      try{
        if(!ai?.image_attachments)throw new Error('Screenshot sending needs connection activation. Your draft is kept.');
        if(files.length+images.length>3)throw new Error('Attach up to three screenshots.');
        const selected=[];
        for(const file of files){
          if(!['image/png','image/jpeg'].includes(file.type)||file.size>12582912)throw new Error('Choose a PNG/JPEG under 12 MB.');
          const bitmap=await root.createImageBitmap(file);
          try{
            if(bitmap.width*bitmap.height>40000000)throw new Error('Image dimensions are too large.');
            const canvas=root.document.createElement('canvas'),ratio=Math.min(1,1920/Math.max(bitmap.width,bitmap.height));
            canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
            const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
            let data_url;for(const quality of [0.85,0.7,0.5,0.35]){data_url=canvas.toDataURL('image/jpeg',quality);if(data_url.length<=174787)break;}
            if(data_url.length>174787)throw new Error('Crop this screenshot to fit the current image limit.');
            selected.push({name:(file.name||'Pasted screenshot').slice(0,120).replace(/[\x00-\x1f]/g,''),data_url});
          }finally{bitmap.close();}
        }
        images.push(...selected);keepImages();
      }catch(error){message=error.message;noticeKind='error';}
      finally{imageBusy=false;if(current())render();}
    }

    let microphone = null, voiceNotice = "";
    let forceLatest=false,noticeKind='status';
    const businessDrafts=new Map();
    const Recognition = root.SpeechRecognition || root.webkitSpeechRecognition;
    const dailyMode = () => ai?.billing === "chatgpt_subscription" && ai.experience === "daily";
    const escape = value => String(value).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
    const path = "brain-dump/" + encodeURIComponent(view.id), base = core.apiBase(view);
    const current = () => isCurrent() && host.isConnected !== false;
    const q = (id) => host.querySelector("#" + id);
    const appendTools=html=>{
      const panel=q('native-chat-tools');
      (panel?.insertAdjacentHTML ? panel : host).insertAdjacentHTML('beforeend',html);
    };
    function resizeComposer() {
      const input=q('conversation-text');
      if(!input?.style)return;
      input.style.height='0px';input.style.height=Math.min(180,Math.max(52,input.scrollHeight))+'px';
    }
    function capture() {
      const input = q("conversation-text");
      if (input) draft = input.value;
      return keep(storage, view.id, draft, ownerScope);
    }
    function update() {
      for(const id of ['today-action-wording','today-action-approve','today-action-dismiss'])if(q(id))q(id).disabled=busy||leaving;
      const locked = busy || leaving;
      host.querySelectorAll("input,textarea,select,button").forEach(node => {
        if (locked && node!==q('conversation-text')) node.disabled = true;
      });
      if(q('conversation-text'))q('conversation-text').disabled=leaving;
      if(q('brain-dump-send-text'))q('brain-dump-send-text').disabled=imageBusy || locked || ['thinking','response_failed'].includes(view.status) || uncertain || !draft.trim();
      if (busy && aiPreview) {
        if (q("native-ai-revoke")) q("native-ai-revoke").disabled = false;
        if (q("native-ai-stop")) q("native-ai-stop").disabled = false;
      }
      if(q("conversation-text"))q("conversation-text").readOnly=!!microphone;
    }
    async function run(action) {
      if (busy || leaving || imageBusy) return;
      capture(); busy = true; noticeKind='status'; update();
      try { if(microphone){const listening=microphone;listening.stop();await listening.brainDumpFinished;} await action(); }
      catch (error) { noticeKind='error';message = (/usage limit reached/i.test(error.message) && ai?.billing==='chatgpt_subscription' ?
        'Your ChatGPT/Codex subscription allowance for AI replies has reached its limit. Your ACC workspace is still available; no extra credits or paid API fallback are used.' : error.message)+" Your saved messages and browser draft are retained."; }
      finally { endProgress();busy = false; if (current() && !leaving) render(); }
    }
    async function reload() {
      const fresh = await request(base);
      core.settleSubmissions(storage, fresh);
      view = fresh; uncertain = false;
    }
    const nonce = () => root.crypto?.randomUUID?.() || ("native-" + Date.now().toString(36) + Math.random().toString(36).slice(2));
    async function aiStatus() {
      const result = await request(base + "/ai");
      if (!current()) return;
      capture(); ai = result.status; aiPreview = result.preview; staleTicket = result.stale_ticket || null;
      if(ai?.available && ai.subscription?.ready && /usage limit reached|allowance for AI replies has reached its limit/i.test(message)){
        message='Your ChatGPT/Codex allowance is available again. Your draft is kept; Send when ready.';noticeKind='status';
      }
      if (result.context_notice) message = result.context_notice;
    }
    async function prepareAI(text, retry=false) {
      if (!retry && (!text.trim() || text.length > 10000)) throw new Error("Write 1–10,000 characters.");
      const submitted = text, before = view;
      const receipt = retry ? null : core.trackSubmission(storage, before, text, "text");
      try {
        const action = retry ? {client_request_id:nonce(),retry:true} : {client_request_id:nonce(),text,input_method:"text"};
        if (!retry && images.length) action.images=images.map(image=>({...image}));
        if (includeResearch && ai?.online_research_available) action.online_research = true;
        if (includeProject && ai?.project_evidence) {
          if (ai.project_evidence.kind === "today_context_selection") action.project_context_plan_sha256 = ai.project_evidence.plan_sha256;
          else action.project_evidence_sha256 = ai.project_evidence.sha256;
        }
        const result = await request(base + "/ai/prepare", {method:"POST",body:JSON.stringify(action)});
        capture(); view = result.conversation; aiPreview = result; staleTicket = null; includeProject = false; includeResearch = false;
        if (receipt) core.settleSubmissions(storage, view, receipt.id);
        if (!retry && action.images) {images=[];keepImages();}
        if (!retry && draft === submitted) {draft="";keep(storage,view.id,draft,ownerScope);}
        message = "Your words are saved. Review this conversation context before permitting transmission.";
        return true;
      } catch (error) {
        capture();
        try {
          await reload(); await aiStatus();
          if (aiPreview) {
            const saved=view.turns[view.turns.length-1]?.response_diagnostic;
            if(saved?.kind==='user_image_attachments' && JSON.stringify(saved.images)===JSON.stringify(images)){images=[];keepImages();}
            if (!retry && draft === submitted) {draft="";keep(storage,view.id,draft,ownerScope);}
            includeProject = false;
            message = "Your saved request was recovered. Nothing was sent to OpenAI.";
            return false;
          }
        } catch { /* Retain text and the existing recovery receipt; never resend. */ }
        uncertain = true; throw error;
      }
    }
    async function refreshShared(reason) {
      if (!ai?.project_history && !ai?.codex_history) return;
      const result=await request('/api/project-context/history/refresh',{method:'POST',body:JSON.stringify({reason})});
      if (current()) {capture();message=result.notice;await aiStatus();render();}
    }
    async function sendAI(fromSend=false) {
      const preview = aiPreview;
      if (!preview || !(dailyMode() && fromSend === true) && !q("native-ai-consent")?.checked) throw new Error("Approve transmission of this exact reviewed request first.");
      let result;
      try {
        result = await request(base + "/ai/send",{method:"POST",body:JSON.stringify({
          ticket_id:preview.ticket.id,request_sha256:preview.ticket.request_sha256,consent:true})});
      } catch (error) {
        capture(); try {await reload();await aiStatus();} catch { /* No automatic resend. */ }
        throw error;
      }
      capture(); view = result.conversation; aiPreview = null;
      message = "AI reply saved with " + result.model + ". Your source messages remain unchanged.";
      try {await aiStatus();} catch { /* Never repeat the successful provider request. */ }
    }
    async function submitMessage(retry=false) {
      if(!retry && (uncertain || ['thinking','response_failed'].includes(view.status)))throw new Error('Check or retry the saved reply before sending another message. Your new draft is kept.');
      forceLatest=true;
      const text=q("conversation-text")?.value || draft;
      if(images.length && !ai?.image_attachments)throw new Error("Screenshot sending needs activation. Your draft is kept.");
      // A stale quota snapshot is a connection state, not permission to silently
      // replace a requested AI reply with an offline acknowledgement.
      if(ai?.billing === "chatgpt_subscription"){
        await request("/api/brain-dump/ai/subscription",{method:"POST",body:JSON.stringify({action:"connect"})});
        await aiStatus();
        if(!ai.available)throw new Error(ai.remaining<=0 ? "ACC's current AI permission has ended. Your words are kept; it needs renewal in Connections and context." : ai.subscription?.notice || "ChatGPT is unavailable. Your words are kept.");
      }
      if(ai?.available){
        message="Finding relevant saved and connected context…";startProgress(message);
        if(current()){render();update();}
        const prepared=await prepareAI(retry ? "" : text,retry);
        // Only the foreground Send/Try again action can continue. A recovered
        // preparation, opening a page, or refreshing status never transmits.
        if(prepared && dailyMode()){
          message="ACC is replying…";startProgress(message);
          if(current()){render();update();}
          await sendAI(true);
        }
      }else if(retry){
        const result=await request(base+"/retry",{method:"POST",body:"{}"});view=result.conversation;
        message="The saved turn was retried locally; no user message was duplicated.";
      }else await send(text);
    }
    async function resumeAI(){
      if(dailyMode()){
        await request("/api/brain-dump/ai/subscription",{method:"POST",body:JSON.stringify({action:"connect"})});
        await aiStatus();
      }
      await sendAI(dailyMode());
    }
    function toggleMicrophone(){
      if(microphone){microphone.stop();return;}
      if(!Recognition || busy || leaving || ["thinking","response_failed"].includes(view.status))return;
      capture();
      microphone=core.createVoiceCapture({Recognition,baseText:draft,
        onText(text){
          draft=text;
          if(!keep(storage,view.id,text,ownerScope)){
            message="Browser recovery storage is unavailable. Keep this page open to retain your captured words.";
            if(current()&&q("conversation-error"))q("conversation-error").textContent=message;
          }
          if(current() && q("conversation-text"))q("conversation-text").value=text;
        },
        onState(state,notice){
          voiceNotice=notice || (state==="listening"?"Listening…":state==="starting"?"Starting microphone…":state==="stopping"?"Finishing your words…":"Review your words, then Send.");
          if(current()){
            if(q("voice-status"))q("voice-status").textContent=voiceNotice;
            if(q("voice-listen"))q("voice-listen").textContent=["starting","listening"].includes(state)?"Stop microphone":"Start microphone";
          }
        },
        onEnd(){microphone=null;if(current()&&!busy)render();}});
      microphone.start();
      update();
    }
    async function withdrawAI(all=false) {
      const ticket = aiPreview?.ticket || staleTicket;
      if (!all && !ticket) return;
      try {
        await request(all ? "/api/brain-dump/ai/allowance" : base + "/ai/revoke", {
          method:"POST",body:JSON.stringify(all ? {revoke:true} : {ticket_id:ticket.id})});
        if (all && ticket) {
          await request(base + "/ai/revoke",{method:"POST",body:JSON.stringify({ticket_id:ticket.id})});
        }
        capture(); aiPreview = null; staleTicket = null; await reload();
        if (all) ai = {...ai,available:false};
        message = "AI permission withdrawn. Saved messages are retained; nothing will be resent automatically.";
      } catch (error) {message = error.message;}
      if (current()) {capture();render();}
    }
    function evidenceHtml(evidence) {
      if (!evidence) return "";
      const labels = {observed_git_state:"Observed Git metadata",reported_implementation:"Reported implementation",
        connector_reported_progress:"Connector-reported progress",reviewed_next_actions:"Reviewed next action; execution needs approval",
        codex_reported_progress:"Codex-reported progress",founder_confirmed_decisions:"Founder-confirmed decision",
        founder_confirmed_achievements:"Founder-confirmed achievement",approval_request:"Approval request",approval_decision:"Explicit approval decision",
        gita_conversation_text:"Gita conversation text; not verified outcomes",codex_conversation_text:"Codex event text; not verified outcomes",
        current_workspace_file_text:'Current ACC file excerpt; not runtime/test verification'};
      if (evidence.kind === "today_context_selection") return '<p>Optional authorized project context: ' +
        (evidence.git ? 'one bounded Git metadata observation; ' : '') + 'reviewed document reports: ' +
        escape(evidence.documents.join(", ") || "none") + '. Capture occurs only when selected for preparation; no live Codex ingestion.</p>' +
        (evidence.business_sources ? '<p>Reviewed business contributions: '+escape(evidence.business_sources.join(", "))+'. Pending proposals are excluded.</p>' : '') +
        '<p>Source permission expires ' + escape(evidence.expires_at) + '. Git freshness: ' + escape(evidence.max_age_seconds) +
        ' seconds. Selection SHA-256 ' + escape(evidence.plan_sha256) + '</p>';
      return '<details><summary>Context used for this request · ' + escape(evidence.as_of) + '</summary>' +
        evidence.entries.map(item=>'<p><strong>'+escape(item.id)+' · '+escape(labels[item.evidence_class || item.kind] || item.kind)+'</strong><br>'+escape(item.summary)+
          (item.observed_at ? '<br>Original observation/report: '+escape(item.observed_at)+' · Captured: '+escape(item.captured_at)+' · '+escape(item.freshness) : '') +
          (["chatgpt_message","codex_message"].includes(item.kind) ? '<br>Speaker: '+escape(item.data.speaker)+' · Source time basis: '+escape(item.data.source_time_basis)+
            '<br>Chat '+escape(item.origin.thread_id)+' · Message '+escape(item.origin.item_id) : '') +
          (item.kind === 'notion_page' ? '<br>Notion page: '+escape(item.origin.url)+' · Last edited: '+escape(item.data.source_edited_at || 'not supplied')+' · Retrieved: '+escape(item.captured_at) : '')+
          (item.kind === 'workspace_file' ? '<br>File: '+escape(item.origin.source_ref)+' · Lines '+escape(item.origin.line_start)+'–'+escape(item.origin.line_end)+' · File SHA-256 '+escape(item.origin.file_sha256) : '')+
          '<br>Source: '+escape(item.source_ref)+' · SHA-256 '+escape(item.source_sha256)+'</p>' +
          (item.kind === "git_observation" ? '<pre>'+escape(JSON.stringify(item.data,null,2))+'</pre>' : '')).join("") +
        '<p>Coverage and limits: '+escape(evidence.missing_connections.join("; "))+'</p><p>Snapshot SHA-256 '+escape(evidence.sha256)+'</p></details>';
    }
    function aiPanel() {
      if (!ai) return;
      const subscription = ai.billing === "chatgpt_subscription";
      const history = ai.project_history;
      const historyStatus = history ? '<p><strong>Gita history</strong>: '+(history.available ? escape(history.known_threads)+' known chats; '+
        (history.coverage_complete ? 'returned-text coverage complete' : 'coverage is partial or unverified')+'. Last successful source delivery: '+escape(history.last_successful_sync?.created_at || 'not verified')+
        (history.refresh_requested ? '. Refresh is queued; this does not establish fresh Gita access.' : '')+
        '. Relevant passages are included automatically from all authorized imported Gita text. Attachments are excluded.' : escape(history.notice))+'</p>'+
        (history.available ? '<button id="native-gita-revoke" type="button" class="secondary-button">Disconnect Gita history; keep saved words</button>' : '') : '';
      let connection = "";
      if (subscription) {
        const plan = ai.subscription || {}, quota = plan.quota || {state:"unavailable",windows:[]};
        const warning = {warning:"Approaching a usage limit.",critical:"Very close to a usage limit.",limit_reached:"Usage limit reached.",
          unavailable:"Remaining subscription usage is unavailable.",stale:"Usage information is stale; refresh it."}[quota.state] || "";
        const login = plan.login_url && /^https:\/\/auth\.openai\.com\//.test(plan.login_url) ?
          '<p><a target="_blank" rel="noopener noreferrer" href="'+escape(plan.login_url)+'">Continue with ChatGPT in your browser</a></p>' : '';
        connection = '<p><strong>Using ChatGPT plan</strong> · '+escape(plan.account?.email || "Not connected")+'</p><p>'+escape(plan.notice || "Connect to continue.")+'</p>'+
          '<p role="status">'+escape(warning)+(plan.limit_reached && quota.state !== "limit_reached" ? ' A previously reached limit still needs fresh verification.' : '')+'</p>'+
          (quota.windows || []).map(w=>'<p>'+escape(w.bucket)+' · '+escape(w.remaining_percent)+'% remaining in the '+escape(w.duration_minutes)+
            '-minute window. Resets '+escape(new Date(w.resets_at * 1000).toLocaleString())+'.</p>').join('')+
          '<p>Quota checked: '+escape(quota.observed_at || "not yet")+'. Shared with other use of this plan.</p>'+
          '<p><a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">Manage usage</a></p>'+
          '<p>Credit overflow must stay disabled in ChatGPT settings. ACC never buys credits or switches to API-key billing.</p>'+
          '<button id="native-subscription-signin" type="button">Continue with ChatGPT</button> '+
          '<button id="native-subscription-refresh" type="button" class="secondary-button">Refresh connection and usage</button> '+
          '<button id="native-subscription-disconnect" type="button" class="secondary-button">Disconnect ACC session</button>'+login;
      }
      const codexStatus=ai.codex_history ? '<p><strong>Codex shared context</strong>: '+(ai.codex_history.available ?
        'Last source delivery: '+escape(ai.codex_history.last_successful_sync?.created_at || 'not verified')+'. '+escape(ai.codex_history.last_successful_sync?.detail || '')+' These are dated prompt/final-reply records; intermediate tool actions and full history are not included.' : escape(ai.codex_history.notice))+'</p>'+
        (ai.codex_history.available ? '<button id="native-codex-revoke" type="button" class="secondary-button">Disconnect Codex shared context; keep saved words</button>' : '') : '';
      const daily=dailyMode(), quota=ai.subscription?.quota;
      const lastUsage=[...view.turns].reverse().find(turn=>turn.speaker==='assistant' && turn.api_usage?.billing==='chatgpt_subscription')?.api_usage;
      const tokens=value=>Number.isSafeInteger(value) && value>=0 ? escape(value) : 'not reported';
      const simple=daily ? '<p>Send uses your ChatGPT plan and this conversation’s authorized context. No API-key billing.</p>'+
        (quota?.state==="warning" || quota?.state==="critical" ? '<p role="status">'+(quota.state==="critical"?'Very close to your subscription limit.':'Approaching your subscription limit.')+'</p>' : '')+
        (q('native-chat-tools') ? '' : '<details><summary>Connections and context</summary>') : '';
      const notionStatus=ai.notion_context ? '<p><strong>Notion</strong>: '+escape(ai.notion_context.notice)+
        (ai.notion_context.checked_at ? ' Checked '+escape(ai.notion_context.checked_at)+'.' : '')+'</p>'+
        '<button id="native-notion-connect" type="button">Connect Notion</button> '+
        '<button id="native-notion-disconnect" type="button" class="secondary-button">Disconnect Notion</button>'+
        (notionLogin ? '<p><a href="'+escape(notionLogin)+'" target="_blank" rel="noopener noreferrer">Sign in to Notion once</a>, then return here and Send.</p>' : '') : '';
      const workspaceStatus=ai.workspace_context ? '<p><strong>ACC project view</strong>: '+escape(ai.workspace_context.notice)+'</p>'+
        (ai.workspace_context.available ? '<button id="native-workspace-revoke" type="button" class="secondary-button">Disconnect read-only project view; keep saved words</button>' : '') : '';
      const status = "<section>" + simple + connection + (lastUsage ? '<p>Last saved reply tokens: '+tokens(lastUsage.input_tokens)+' input; '+tokens(lastUsage.output_tokens)+' output; '+tokens(lastUsage.total_tokens)+' total. These counts are not your remaining subscription allowance.</p>' : '')+'<p>ACC memory: '+(ai.native_memory ? 'relevant saved conversations in My ACC are included automatically.' : 'current conversation only.')+'</p>'+ historyStatus + codexStatus + notionStatus + workspaceStatus + (history || ai.codex_history ?
        '<button id="native-context-refresh" type="button" class="secondary-button">Request latest shared context</button><p>Refresh is on use. A request is not proof that the source publisher delivered fresh data; no scheduled polling runs.</p>' : '') + "<p>Brain Dump AI: " + escape(ai.model) + " · " + escape(ai.remaining) +
        (subscription ? " authorized request attempts remaining; this is not your subscription balance." : " attempts remaining.") +
        " No other owner records are included; writing permissions are separate.</p>" +
        '<button id="native-ai-stop" type="button" class="secondary-button">Disable this AI allowance</button>';
      let review = "";
      if (aiPreview) {
        const turns = [...aiPreview.context.historical_user_statements,...aiPreview.context.recent_turns].sort((a,b)=>a.sequence-b.sequence);
        review = '<h2>Review before sending</h2><p>Your message is saved locally. ' +
          (subscription ? 'This request uses your ChatGPT subscription allowance. ' : 'Maximum estimate: $'+escape(Number(aiPreview.maximum_estimate_usd).toFixed(6))+'. ') + 'Earlier context is bounded; ' +
          escape(aiPreview.context.context_limits.older_turns_omitted) + ' turns are outside the recent window.</p>' +
          '<details><summary>Exact selected conversation messages</summary>' + turns.map(t =>
            '<p><strong>' + escape(t.speaker) + ' · ' + escape(t.created_at) + '</strong><br>' +
            escape(t.text) + (t.text_truncated ? ' [excerpt]' : '') + '</p>').join("") +
          (aiPreview.context.personal_discoveries?.length ? '<p>Reviewed discovery context:</p>' +
            aiPreview.context.personal_discoveries.map(d=>'<p>'+escape(d.status)+': '+escape(d.wording)+(d.set_aside_assistant_wording ? '<br>Earlier assistant wording set aside: '+escape(d.set_aside_assistant_wording) : '')+'</p>').join("") : '') +
          '</details>' + evidenceHtml(aiPreview.context.project_evidence) +
          (aiPreview.context.authorized_project_history?.kind === 'project_context_envelope' ? evidenceHtml(aiPreview.context.authorized_project_history) :
            aiPreview.context.authorized_project_history ? '<p>'+escape(aiPreview.context.authorized_project_history.notice || aiPreview.context.authorized_project_history.missing_connections?.join('; ') || 'Gita history coverage is incomplete.')+'</p>' : '') +
          (aiPreview.context.authorized_codex_history?.kind === 'project_context_envelope' ? evidenceHtml(aiPreview.context.authorized_codex_history) : '') +
          (aiPreview.context.authorized_workspace_context?.kind === 'project_context_envelope' ? evidenceHtml(aiPreview.context.authorized_workspace_context) :
            aiPreview.context.authorized_workspace_context ? '<p>'+escape(aiPreview.context.authorized_workspace_context.notice)+'</p>' : '')+
          (aiPreview.context.authorized_notion_context?.kind === 'project_context_envelope' ? evidenceHtml(aiPreview.context.authorized_notion_context) :
            aiPreview.context.authorized_notion_context ? '<p>'+escape(aiPreview.context.authorized_notion_context.notice)+'</p>' : '')+
          '<p>OpenAI receives these selected conversation words, the authorized source excerpts listed here, any selected project snapshot, and ACC’s conversation instructions. store:false does not promise zero provider retention.</p>' +
          (subscription ? '<p>'+escape(aiPreview.preview_notice || ai.preview_notice)+'</p>' : '') +
          (aiPreview.request_json ? '<details><summary>'+(subscription ? 'Exact ACC input to Codex' : 'Exact request to OpenAI')+' · '+escape(aiPreview.request_bytes)+' bytes</summary><pre>'+escape(aiPreview.request_json)+'</pre></details>' : '') +
          (daily ? '<p>'+(busy ? 'ACC is processing your Send. This preview does not indicate whether transmission has completed; no second submission is needed.' : 'Your saved request has not been sent. Send it when ready.')+'</p>' : '<label><input id="native-ai-consent" type="checkbox"> I permit this exact reviewed '+(subscription ? 'ACC input to be processed by Codex using my ChatGPT plan' : 'request to be sent to OpenAI')+'.</label>') +
          '<button id="native-ai-send" type="button"' + (ai.available || daily ? '' : ' disabled') + '>'+(daily?'Send saved message':'Send this request to OpenAI')+'</button>' +
          '<button id="native-ai-revoke" type="button" class="secondary-button">Keep saved message; cancel AI request</button>';
      }
      appendTools(status + (!aiPreview && ai.project_evidence ?
        evidenceHtml(ai.project_evidence) + '<label><input id="native-project-context" type="checkbox"' + (includeProject ? ' checked' : '') + '> Include reviewed project context for my next request. When authorized, capture fresh Git metadata before preview. This does not grant other-owner access.</label>' : '') + review +
        (staleTicket ? '<p>Saved words are retained. Cancel the unavailable request before preparing again.</p><button id="native-ai-revoke" type="button" class="secondary-button">Keep saved message; cancel unavailable request</button>' : '') +
        (!aiPreview && ai.online_research_available ? '<label><input id="native-online-research" type="checkbox"'+(includeResearch ? ' checked' : '')+'> Allow web research for this request. Relevant queries leave ACC; accessible sources can be incomplete. This does not enable the paid X API or contact anyone.</label>' : '') +
        '<button id="native-ai-local" type="button" class="secondary-button">Save or retry locally without AI</button>'+(daily&&!q('native-chat-tools')?'</details>':'')+'</section>');
      q("native-online-research")?.addEventListener("change",()=>{includeResearch=!!q("native-online-research").checked;});
      q('native-workspace-revoke')?.addEventListener('click',()=>run(async()=>{
        await request('/api/project-context/workspace',{method:'POST',body:JSON.stringify({action:'disconnect'})});
        await aiStatus();message='Read-only project view disconnected. Your saved words remain.';
      }));
      q("native-context-refresh")?.addEventListener("click",()=>run(()=>refreshShared('manual')));
      q("native-notion-connect")?.addEventListener("click",()=>run(async()=>{
        const result=await request('/api/project-context/notion',{method:'POST',body:JSON.stringify({action:'sign_in'})});
        const url=new URL(result.auth_url);
        if(url.origin!=='https://mcp.notion.com' || url.pathname!=='/authorize')throw new Error('Notion returned an unrecognized sign-in address.');
        notionLogin=url.href;
        message='Use the Notion sign-in link in Connections and context. This is a one-time connection, not a per-message checkbox.';
      }));
      q("native-notion-disconnect")?.addEventListener("click",()=>run(async()=>{
        await request('/api/project-context/notion',{method:'POST',body:JSON.stringify({action:'disconnect'})});
        notionLogin=null;await aiStatus();message='Notion disconnected. Your ACC conversations remain saved.';
      }));
      q("native-gita-revoke")?.addEventListener("click",()=>run(async()=>{
        await request('/api/project-context/history/revoke',{method:'POST',body:JSON.stringify({revoke:true})});
        await aiStatus();message='Gita access withdrawn. Imported originals and your draft are retained.';
      }));
      q("native-codex-revoke")?.addEventListener("click",()=>run(async()=>{
        await request('/api/project-context/history/revoke',{method:'POST',body:JSON.stringify({revoke:true,source:'codex'})});
        await aiStatus();message='Codex shared-context access withdrawn. Saved words and your draft are retained.';
      }));
      for (const [id, action] of [["signin","sign_in"],["refresh","connect"],["disconnect","disconnect"]]) {
        q("native-subscription-"+id)?.addEventListener("click",()=>run(async()=>{
          await request("/api/brain-dump/ai/subscription",{method:"POST",body:JSON.stringify({action})});
          await aiStatus();
        }));
      }
      q("native-project-context")?.addEventListener("change",()=>{includeProject=!!q("native-project-context").checked;});
      q("native-ai-send")?.addEventListener("click",()=>run(resumeAI));
      q("native-ai-revoke")?.addEventListener("click",()=>withdrawAI());
      q("native-ai-stop")?.addEventListener("click",()=>withdrawAI(true));
      q("native-ai-local")?.addEventListener("click",()=>run(async()=>{
        if (aiPreview || staleTicket) throw new Error("Cancel the reviewed AI request first; your words are saved.");
        if (view.status === "response_failed") {
          const result=await request(base+"/retry",{method:"POST",body:"{}"});view=result.conversation;
          message="Saved locally with an offline acknowledgement; no AI request was made.";
        } else await send(q("conversation-text").value);
      }));
    }
    async function send(text, recoveryId = null) {
      if (!text.trim() || text.length > 10000) throw new Error("Write 1–10,000 characters before sending.");
      const before = view, submitted = text;
      const receipt = core.trackSubmission(storage, before, text, "text", recoveryId);
      try {
        const result = await request(base + "/turns", {method:"POST", body:JSON.stringify({text, input_method:"text"})});
        capture(); view = result.conversation;
        core.settleSubmissions(storage, view, receipt.id);
        if (draft === submitted) { draft = ""; keep(storage, view.id, draft, ownerScope); }
        message = "Your exact words are saved. AI replies are disabled in private offline mode.";
      } catch (error) {
        capture();
        try {
          const fresh = await request(base);
          if (core.savedSubmittedMessage(before, fresh, text, "text")) {
            view = fresh; core.settleSubmissions(storage, fresh, receipt.id);
            if (draft === submitted) { draft = ""; keep(storage, view.id, draft, ownerScope); }
            message = "The response was interrupted, but your sent words were confirmed saved.";
            return;
          }
        } catch { /* Never resend automatically after an ambiguous response. */ }
        uncertain = true;
        throw error;
      }
    }
    function render() {
      if (!current()) return;
      const priorScroll=scrolling.captureChatScroll?.(q('brain-dump-feed'));
      const inputBefore=q('conversation-text');
      const focused=!!inputBefore && host.ownerDocument?.activeElement===inputBefore;
      const selection=focused ? [inputBefore.selectionStart,inputBefore.selectionEnd,inputBefore.selectionDirection] : null;
      const toolsOpen=q('native-chat-options')?.open || false;
      const recoveries = core.pendingSubmissions(storage, view.id);
      host.innerHTML = core.conversationHtml(view, {chatLayout:true,draft, uncertain, retrying:busy, offline:!ai && !ai?.available,
        pendingReview:!!aiPreview&&!busy,pendingSend:!!aiPreview&&!busy&&dailyMode(),
        recoveries, voice:{recognition:!!Recognition, speech:false, enabled:false}});
      view.turns.forEach((_,index)=>q('acc-copy-turn-'+index)?.addEventListener('click',async()=>{
        const button=q('acc-copy-turn-'+index),turn=view.turns[index];if(!turn||turn.speaker!=='assistant')return;
        try{await root.navigator.clipboard.writeText(turn.text);if(button.nextElementSibling)button.nextElementSibling.textContent='Copied';}
        catch{if(button.nextElementSibling)button.nextElementSibling.textContent='Select the response text and press Ctrl+C to copy.';}
      }));
      view.turns.forEach((turn,index)=>{
        const saved=turn.response_diagnostic?.kind==='user_image_attachments'?turn.response_diagnostic.images:[];
        const article=host.querySelector('[data-conversation-turn="'+index+'"]');
        if(article&&Array.isArray(saved))for(const image of saved)if(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image.data_url||''))article.insertAdjacentHTML('beforeend','<img class="acc-chat-image" alt="'+escape(image.name)+'" src="'+image.data_url+'">');
      });
      const actions=view.business_actions;
      if(actions){
        const accepted=actions.current,proposal=actions.proposal;
        let html='<section aria-label="Business next action">';
        if(accepted)html+='<h3>Your approved next action</h3><p>'+escape(accepted.wording)+'</p><small>Approved '+escape(accepted.reviewed_at)+' · revision '+Number(accepted.revision)+' · saved decision, not completed work.</small><p><a href="#brain-dump/'+encodeURIComponent(accepted.source_record.thread_id)+'">Open the source conversation</a></p>';
        if(proposal && proposal.status==='unsaved'){
          const wording=businessDrafts.get(proposal.turn_id) ?? proposal.action;
          html+='<h3>Recommended next action · not approved</h3><p>'+escape(proposal.reason)+'</p>'+proposal.sources.map(source=>'<blockquote>'+escape(source.quote)+'</blockquote>').join('')+
            '<label for="today-action-wording">Action to approve</label><textarea id="today-action-wording" maxlength="500"'+(busy?' disabled':'')+'>'+escape(wording)+'</textarea>'+
            '<button type="button" id="today-action-approve"'+(busy?' disabled':'')+'>Approve this action</button> '+
            '<button type="button" id="today-action-dismiss"'+(busy?' disabled':'')+'>Dismiss</button><p>Approval saves your decision. It does not execute the action.</p>';
        }
        html+='</section>';host.insertAdjacentHTML('afterbegin',html);
        q('today-action-wording')?.addEventListener('input',event=>businessDrafts.set(proposal.turn_id,event.target.value));
        for(const action of ['approve','dismiss'])q('today-action-'+action)?.addEventListener('click',()=>{
          const wording=action==='dismiss'?proposal.action:(businessDrafts.get(proposal.turn_id) ?? proposal.action);
          run(async()=>{
            await request(base+'/business-actions/'+encodeURIComponent(proposal.turn_id)+'/review',{method:'POST',body:JSON.stringify({proposal_sha256:proposal.proposal_sha256,revision:proposal.revision,action,wording})});
            businessDrafts.delete(proposal.turn_id);await reload();message=action==='approve'?'Your next action is saved.':'Recommendation dismissed. Your conversation is unchanged.';
          });
        });
      }
      const form=q('conversation-form');
      if(developmentHandoffs)form?.insertAdjacentHTML('afterend','<p><a href="#brain-dump/'+encodeURIComponent(view.id)+'/codex-task">Prepare a Codex task</a> · Review and copy; nothing runs automatically.</p>');
      if(form&&(ai?.image_attachments||images.length)){
        form.insertAdjacentHTML('afterbegin','<div class="acc-image-drafts">'+images.map((image,index)=>'<figure><img class="acc-chat-image" alt="'+escape(image.name)+'" src="'+image.data_url+'"><button type="button" id="acc-remove-image-'+index+'" data-remove-image="'+index+'">Remove screenshot</button></figure>').join('')+'</div>');
        form.insertAdjacentHTML('beforeend','<label class="acc-attach-button">Attach screenshot<input id="acc-image-picker" type="file" accept="image/png,image/jpeg" multiple hidden></label><small>Up to 3 screenshots. Resized copies are saved with your message only on Send.</small>');
        q('acc-image-picker')?.addEventListener('change',event=>attach([...event.target.files]));
        images.forEach((_,index)=>q('acc-remove-image-'+index)?.addEventListener('click',()=>{capture();images.splice(index,1);keepImages();render();}));
        q('conversation-text')?.addEventListener('paste',event=>{const files=[...(event.clipboardData?.files||[])];if(files.length){event.preventDefault();attach(files);}});
        form.addEventListener('dragover',event=>event.preventDefault());
        form.addEventListener('drop',event=>{event.preventDefault();attach([...(event.dataTransfer?.files||[])]);});
      }
      appendTools('<p><a href="#learn/context/from/brain_dump/'+encodeURIComponent(view.id)+'">Explore a question from this Brain Dump in LEARN</a> · Separate source consent; no automatic research.</p>');
      if (writing) appendTools('<p><a href="#posts/brain-dump/' + encodeURIComponent(view.id) + '">Review this Brain Dump for POSTS</a> · Separate writing permission is required.</p>');
      else appendTools("<p>Writing permission is separate. This native owner has not been attached to the writing store.</p>");
      if (root.ACCDiscoveries) {
        appendTools('<section id="native-discoveries"></section>');
        const panel = q("native-discoveries");
        panel.innerHTML = root.ACCDiscoveries.panelHtml(view.discoveries || []);
        root.ACCDiscoveries.bind(panel, {records:view.discoveries || [],request,isCurrent:current});
      }
      if (view.status === "thinking" && !aiPreview) {
        appendTools('<button type="button" class="secondary-button" id="native-recover">Stop waiting; keep my saved message</button><p>This cancels only the displayed reply attempt. It does not resend your message or request an AI reply.</p>');
        q("native-recover").addEventListener("click", () => {
          if (!root.confirm("Cancel this pending reply attempt while keeping your saved message? Any late reply from this attempt will be discarded. Retrying is a separate action.")) return;
          return run(async () => {
            const user = view.turns[view.turns.length - 1];
            view = await request(base + "/recover", {method:"POST",body:JSON.stringify({attempt_id:view.response_attempt_id,user_turn_id:user.id})});
            uncertain = false;
            message = "Your saved message is unchanged. The pending attempt was cancelled; nothing was resent.";
          });
        });
      }
      const savedEvidence = [...view.turns].reverse().find(t=>t.speaker==="assistant" && t.response_diagnostic?.project_evidence)?.response_diagnostic.project_evidence;
      if (savedEvidence) appendTools('<section><h2>Project evidence for a saved reply</h2>'+evidenceHtml(savedEvidence)+'</section>');
      aiPanel();
      q("native-daily-resume")?.addEventListener("click",()=>run(resumeAI));
      const quotaState=ai?.subscription?.quota?.state;
      const quotaWarning=quotaState==='critical'?'Your ChatGPT/Codex allowance is nearly used up. No extra credits will be bought.':
        quotaState==='warning'?'You are approaching your ChatGPT/Codex allowance limit.':'';
      q("conversation-error").textContent = noticeKind==='error'?message:[quotaWarning,message].filter(Boolean).join(' ');
      q('conversation-error').className='acc-chat-status'+(noticeKind==='error'?' is-error':'');
      q('conversation-error').setAttribute?.('role',noticeKind==='error'?'alert':'status');
      q("voice-listen")?.addEventListener("click",toggleMicrophone);
      if(q("voice-status"))q("voice-status").textContent=voiceNotice;
      q("conversation-text")?.addEventListener("input", () => {
        const prior=scrolling.captureChatScroll?.(q('brain-dump-feed'));
        draft = q("conversation-text").value;
        if (!keep(storage, view.id, draft, ownerScope)) q("conversation-error").textContent = "Browser recovery storage is unavailable. Keep this page open or send your words before leaving.";
        resizeComposer();scrolling.restoreChatScroll?.(q('brain-dump-feed'),prior);update();
      });
      q('conversation-text')?.addEventListener('keydown',event=>{
        if(event.key!=='Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.keyCode===229 || busy || leaving || uncertain || ['thinking','response_failed'].includes(view.status))return;
        event.preventDefault();
        if(q('conversation-text').value.trim())return run(()=>submitMessage());
      });
      q("conversation-form")?.addEventListener("submit", event => {event.preventDefault(); return run(()=>submitMessage());});
      q("brain-dump-check")?.addEventListener("click", () => run(reload));
      q("conversation-retry")?.addEventListener("click", () => run(()=>submitMessage(true)));
      q("brain-dump-reopen")?.addEventListener("click", () => run(async () => {
        view = await request(base + "/reopen", {method:"POST",body:"{}"});
      }));
      q("brain-dump-pause")?.addEventListener("click", () => run(async () => {
        if (!capture() && draft) throw new Error("Browser recovery storage is unavailable; send or retain your draft before leaving.");
        view = await request(base + "/pause", {method:"POST",body:"{}"});
        if (!capture() && draft) throw new Error("Your conversation is paused, but keep this page open to retain your unsent draft.");
        leaving = true; update();
        try { if (await navigate("today") === false) throw new Error("Destination navigation did not complete."); }
        catch (error) { leaving = false; throw error; }
      }));
      for (const entry of recoveries) {
        q("brain-dump-send-recovery-" + entry.id)?.addEventListener("click", () => run(async () => {
          await reload();
          if (core.pendingSubmissions(storage, view.id).some(item => item.id === entry.id)) {
            await send(entry.text, entry.id);
          }
        }));
        q("brain-dump-discard-recovery-" + entry.id)?.addEventListener("click", () => run(async () => {
          core.discardRecovery(storage, view.id, entry.id);
        }));
      }
      if(q('native-chat-options'))q('native-chat-options').open=toolsOpen;
      resizeComposer();
      const feed=q('brain-dump-feed'),latest=q('brain-dump-latest'),intent=forceLatest;
      forceLatest=false;
      const restore=()=>{
        if(!current() || q('brain-dump-feed')!==feed)return;
        scrolling.restoreChatScroll?.(feed,priorScroll,intent);
        if(latest)latest.hidden=scrolling.captureChatScroll?.(feed)?.nearBottom!==false;
      };
      feed?.addEventListener('scroll',()=>{if(latest)latest.hidden=scrolling.captureChatScroll?.(feed)?.nearBottom!==false;},{passive:true});
      latest?.addEventListener('click',()=>{scrolling.restoreChatScroll?.(feed,null,true);latest.hidden=true;});
      restore();root.requestAnimationFrame?.(restore);
      if(focused && q('conversation-text')){
        q('conversation-text').focus?.({preventScroll:true});
        q('conversation-text').setSelectionRange?.(...selection);
      }
      update();
    }
    const controller = {path, pending:() => busy || leaving || !!microphone, dirty:() => businessDrafts.size>0 || !!draft || core.pendingSubmissions(storage, view.id).length > 0,
      canLeave() {
        if (leaving) return true;
        if (busy || microphone) return false;
        if(businessDrafts.size && !root.confirm?.('Leave without approving this action wording?'))return false;
        return capture() || (!draft && core.pendingSubmissions(storage, view.id).length === 0);
      }, view:() => view};
    active = controller;
    render();
    if (ai) aiStatus().then(async()=>{if(current()){capture();render();await refreshShared('app_open');}}).catch(error=>{if(current()){capture();message=error.message;render();}});
    return controller;
  }
  function mountEntry({host,request,navigate,isCurrent=()=>true,owner,nativeAI=null}) {
    host.innerHTML = core.entryHtml();
    let busy = false, creation = null;
    const button = host.querySelector("#brain-dump-start");
    active = {path:"today",pending:()=>busy,dirty:()=>false,canLeave:()=>!busy};
    if(nativeAI?.project_history || nativeAI?.codex_history){
      host.insertAdjacentHTML('beforeend','<p id="shared-refresh-status" role="status">Requesting current shared context on use. No idle polling.</p>');
      request('/api/project-context/history/refresh',{method:'POST',body:JSON.stringify({reason:'app_open'})}).then(result=>{
        if(isCurrent()&&host.querySelector('#shared-refresh-status'))host.querySelector('#shared-refresh-status').textContent=result.notice;
      }).catch(()=>{if(isCurrent()&&host.querySelector('#shared-refresh-status'))host.querySelector('#shared-refresh-status').textContent='Shared-context refresh unavailable. Saved history is retained; freshness is unverified.';});
    }
    button.addEventListener("click", async () => {
      if (busy) return;
      busy = true; button.disabled = true;
      const now = new Date(), day = [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
      creation ||= {id:root.crypto.randomUUID(),date:day,title:"Brain Dump"};
      try {
        const saved = await request("/api/brain-dump/threads", {method:"POST",body:JSON.stringify(creation)});
        busy = false; button.disabled = true;
        await navigate("brain-dump/" + encodeURIComponent(saved.id));
      } catch (error) {
        if (isCurrent()) host.querySelector("#brain-dump-start-error").textContent = error.message + " Retry keeps the same conversation ID.";
      } finally {busy = false;if(isCurrent())button.disabled = false;}
    });
    return core.mountList(host.querySelector("#brain-dump-recent"), {request});
  }
  function canLeave() {
    if (!active) return true;
    if (!active.canLeave()) {
      root.history?.replaceState(null,"","#" + active.path);
      return false;
    }
    active = null; return true;
  }
  const api={mount,mountEntry,canLeave,isPending:()=>!!active?.pending(),isDirty:()=>!!active?.dirty(),
    mountHistory:(host,request)=>core.mountList(host,{request,limit:20,history:true})};
  root.ACCNativeBrainDump=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
