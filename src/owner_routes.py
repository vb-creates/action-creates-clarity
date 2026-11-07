"""Four retained owners served by the existing ACC handler; no default owner."""
import re
import sqlite3
from urllib.parse import urlparse
from .storage_owners import OwnerDatabaseProxy,NativeOwnerProxy
from .posts import WritingStore,strict_json
from .reading import ReadingStore
from .writing_conversations import ConversationWritingSources
from .writing_generation import WritingGeneration
from .writing_long import LongPosts
from .newsletter import Newsletter
from .contextual_learn import ContextualLearn

NATIVE_GET=re.compile(r"/api/brain-dump/(?:threads(?:/[A-Za-z0-9_-]{1,80})?|discoveries(?:/[A-Za-z0-9_-]{1,80})?)")
NATIVE_POST=re.compile(r"/api/brain-dump/(?:threads(?:/[A-Za-z0-9_-]{1,80}/(?:turns|retry|pause|reopen|recover))?|discoveries/[A-Za-z0-9_-]{1,80}/review)")
READING_GET=re.compile(r"/api/learn/reading(?:/[A-Za-z0-9_-]{1,80}|/recommendations/[A-Za-z0-9_-]{1,80})?")
READING_POST=re.compile(r"/api/learn/reading(?:/[A-Za-z0-9_-]{1,80}/events|/sources/[A-Za-z0-9_-]{1,80}/permission)?")
DRAFT_GET=re.compile(r"/api/writing(?:/[A-Za-z0-9_-]{1,80})?")
SOURCE_GET=re.compile(r"/api/(?:posts/brain-dumps(?:/[A-Za-z0-9_-]{1,80}(?:/writing-generations|/long-posts)?)?|posts/voice-preferences|writing-generation/[A-Za-z0-9_-]{1,80}|long-posts/[A-Za-z0-9_-]{1,80}|newsletter(?:/[A-Za-z0-9_-]{1,80})?)")
SOURCE_POST=re.compile(r"/api/posts/(?:voice-preferences|brain-dumps/[A-Za-z0-9_-]{1,80}/(?:permission|prepare-writing|long-posts/prepare))")

class _OwnerFormatService:
    """Server-owned adapter selection, bound to one declared owner's database/ledgers."""
    def __init__(self, registry, service, mock_provider, evaluations):
        from .writing_long_evaluation import LongEvaluation
        from .newsletter_evaluation import NewsletterEvaluation
        expected = LongEvaluation if service is LongPosts else NewsletterEvaluation
        evaluations = {} if evaluations is None else evaluations
        if not isinstance(evaluations, dict) or not set(evaluations) <= set(registry.owners):
            raise ValueError("Declare exact writing evaluation owner identities.")
        if evaluations and mock_provider is not None:
            raise ValueError("Never mix mock writing and real evaluation adapters.")
        self.registry = registry
        self.services = {}
        ledger_paths = set()
        source_paths = {owner.db.path.resolve() for owner in registry.owners.values()}
        for key, owner in registry.owners.items():
            evaluation = evaluations.get(key)
            if evaluation is not None:
                cap = owner.capabilities()
                feature = "long_storage" if service is LongPosts else "newsletter_storage"
                if owner.role != "native" or not cap[feature] or not cap["writing_write"]:
                    raise ValueError("Evaluation requires this native owner's installed format and writing scope.")
                if not isinstance(evaluation, expected) or set(evaluation.stages) != {"topics", "draft"}:
                    raise ValueError("Use the existing bounded two-stage provider adapter.")
                for controller in evaluation.stages.values():
                    path = controller.ledger.path.resolve()
                    if controller.db is not owner.db or path in source_paths or path in ledger_paths:
                        raise ValueError("Evaluation databases and durable ledgers must remain owner-isolated.")
                    ledger_paths.add(path)
            self.services[key] = service(owner.db, mock_provider=mock_provider, evaluation=evaluation)

    def __getattr__(self, name):
        return getattr(self.services[self.registry.require().id], name)


def make_owner_handler(registry, *, native_ai=None, writing_mock_provider=None,
                       long_mock_provider=None, newsletter_mock_provider=None,
                       long_evaluations=None, newsletter_evaluations=None, learn_mock_provider=None, learn_ai=None, short_evaluations=None, project_bridge=None,
                       development_handoffs=None, today_marketing=False):
    from .server import make_handler
    if native_ai is not None:
        native_ai.today_marketing = today_marketing
        native_ai.today_marketing_bridge = project_bridge
    # Bind the reviewed functions at startup, before development edits. Live
    # publishers use this service, never reopen receipts against changing files.
    from tools.acc_context_hook import publish_event,native_context
    from tools.serve_shared_writing import ASSETS
    if development_handoffs is not None:
        from .development_handoffs import DevelopmentHandoffs
        if (not isinstance(development_handoffs, DevelopmentHandoffs)
                or registry.owners.get(development_handoffs.owner.id) is not development_handoffs.owner
                or development_handoffs.policy.value["manifest_sha256"] != registry.catalog()["manifest_sha256"]
                or not native_ai or not native_ai.codex_history
                or native_ai.codex_history.history.owner is not development_handoffs.owner
                or native_ai.codex_history.history.policy.sha256 != development_handoffs.policy.value["codex_source_sha256"]):
            raise PermissionError("Development handoffs need the exact native owner, manifest and existing Codex return source.")
        native_ai.codex_history.development_handoffs = development_handoffs
    proxy=OwnerDatabaseProxy(registry)
    from .owner_writing import OwnerShortPosts
    generation=OwnerShortPosts(registry,writing_mock_provider,short_evaluations)
    def learn_source_guard(source):
        owner=registry.require()
        if not isinstance(source,dict):raise ValueError("Select an exact source.")
        if source.get("type")=="build" and not owner.capabilities()["build_read"]:raise PermissionError("BUILD context is owned by read-only history; no cross-owner permission exists.")
        if source.get("type")=="brain_dump" and owner.role!="native":raise PermissionError("Native context belongs to its native owner.")
    if learn_ai:
        from .learn_ai import LearnAI
        if not isinstance(learn_ai,LearnAI) or learn_mock_provider:
            raise ValueError("Use a separately armed LEARN adapter, never a mixed mock provider.")
        for identity in learn_ai.policy.value["owners"]:
            owner=registry.owners.get(identity)
            if not owner or owner.role!="native" or not owner.capabilities()["contextual_learn_write"]:
                raise PermissionError("LEARN AI requires existing native contextual storage and write access.")
        protected={o.db.path.resolve() for o in registry.owners.values()}
        if learn_ai.policy.ledger.resolve() in protected or (native_ai and learn_ai.policy.ledger==native_ai.policy.ledger):
            raise ValueError("LEARN allowance metadata must be separate from owner stores and native AI.")
    learning=ContextualLearn(proxy,mock_provider=learn_mock_provider,source_guard=learn_source_guard,
        answer_provider_for=lambda:learn_ai if learn_ai and registry.require().id in learn_ai.policy.value["owners"] else None,
        answer_owner_for=lambda:registry.require().id)
    long_posts=_OwnerFormatService(registry,LongPosts,long_mock_provider,long_evaluations)
    newsletter=_OwnerFormatService(registry,Newsletter,newsletter_mock_provider,newsletter_evaluations)
    # The two formats cannot share allowance ledgers either. No CLI/request can
    # construct or arm adapters; normal guarded startup supplies neither mapping.
    long_ledgers={c.ledger.path.resolve() for s in long_posts.services.values() if s.evaluation
                  for c in s.evaluation.stages.values()}
    news_ledgers={c.ledger.path.resolve() for s in newsletter.services.values() if s.evaluation
                  for c in s.evaluation.stages.values()}
    short_ledgers={s.ledger.path.resolve() for s in generation.services.values() if hasattr(s,"ledger")}
    if long_ledgers & news_ledgers or short_ledgers & (long_ledgers|news_ledgers):raise ValueError("Writing formats need distinct bounded ledgers.")
    base=make_handler(proxy,writing_generation=generation,long_posts=long_posts,newsletter=newsletter,
                      native_brain_dump=NativeOwnerProxy(registry),contextual_learn=learning)
    class Handler(base):
        _response_owner=None
        def log_message(self,*args):pass

        def end_headers(self):
            if self._response_owner:self.send_header("X-ACC-Storage-Owner",self._response_owner)
            return super().end_headers()

        def selected(self,action):
            self._response_owner=None
            if not self.safe_origin():return self.respond(403,{"error":"Local access only"})
            try:token=registry.select(self.headers)
            except PermissionError as exc:return self.respond(403,{"error":str(exc)})
            try:
                owner=registry.require();self._response_owner=owner.id
                return action(owner,owner.capabilities())
            except KeyError:return self.respond(404,{"error":"Record not found in the selected owner; no other store was searched."})
            except (ValueError,TypeError):return self.respond(400,{"error":"Invalid owner-scoped request."})
            except BlockingIOError as exc:return self.respond(409,{"error":str(exc)})
            except PermissionError as exc:return self.respond(403,{"error":str(exc)})
            except RuntimeError as exc:return self.respond(503,{"error":str(exc)})
            except sqlite3.DatabaseError:return self.respond(503,{"error":"Selected owner storage refused the operation; no migration or fallback was attempted."})
            finally:registry.selected.reset(token)

        def do_GET(self):
            self._response_owner=None
            if not self.safe_origin():return self.respond(403,{"error":"Local access only"})
            path=urlparse(self.path).path
            if path == '/today-marketing.js':
                from .server import STATIC
                return self.respond(200, (STATIC / 'today-marketing.js').read_bytes(), 'text/javascript; charset=utf-8')
            if path in {'/today-conversation.js', '/today-conversation.css'} and today_marketing:
                from .server import STATIC
                content_type = 'text/javascript' if path.endswith('.js') else 'text/css'
                return self.respond(200, (STATIC / path[1:]).read_bytes(), content_type + '; charset=utf-8')
            if path=="/api/project-context/notion/callback":
                try:
                    if not native_ai or not native_ai.notion_context:raise PermissionError("Notion is not configured.")
                    result=native_ai.notion_context.callback(urlparse(self.path).query)
                    self.send_response(303)
                    self.send_header("Location","/#today")
                    self.send_header("Cache-Control","no-store")
                    self.send_header("Referrer-Policy","no-referrer")
                    self.send_header("Content-Length","0")
                    self.end_headers()
                    return
                except (PermissionError,RuntimeError,ValueError):
                    return self.respond(403,{"error":"Notion sign-in was not completed. Return to ACC and connect again; no request was sent."})
            if path=="/api/storage-owners":
                catalog=registry.catalog()
                from .subscription_ai import SubscriptionAI
                if isinstance(native_ai,SubscriptionAI) and native_ai.policy.value.get("experience")=="daily":
                    identity=native_ai.policy.value["owners"][0]
                    owner=registry.owners.get(identity)
                    if owner and owner.role=="native" and "native_write" in owner.permissions:
                        catalog={**catalog,"daily_workspace":{"owner":identity,"label":"My ACC"}}
                return self.respond(200,catalog)
            if path in ASSETS or path in {"/development-handoffs.js","/storage-owners.js","/api/config"}:
                return super().do_GET()
            return self.selected(lambda owner,cap:self.owner_get(path,owner,cap))

        def owner_get(self,path,owner,cap):
            if path == '/api/today/marketing':
                if not today_marketing:raise PermissionError('TODAY marketing is not activated.')
                from .today_marketing import TodayMarketing
                return self.respond(200, TodayMarketing(owner, project_bridge).view())
            handoff=re.fullmatch(r"/api/brain-dump/threads/([A-Za-z0-9_-]{1,80})/development-handoffs(?:/([A-Za-z0-9_-]{1,80})/prompt)?",path)
            if handoff:
                if not development_handoffs:raise PermissionError("Development handoffs are not activated.")
                development_handoffs.require_owner(owner)
                conversation,task=handoff.groups()
                return self.respond(200,development_handoffs.prompt(conversation,task) if task else development_handoffs.listing(conversation))
            if path=="/api/project-context/history":
                if not native_ai or not native_ai.project_history:raise PermissionError("Gita history is not configured.")
                if owner.id!=native_ai.project_history.owner:raise PermissionError("History belongs to another owner.")
                return self.respond(200,native_ai.project_history.option(owner))
            if path in {"/api/capabilities","/api/private-status"}:
                cap={**cap, 'today_marketing': bool(today_marketing and owner.role == 'native' and 'project_context_write' in owner.permissions and 'native_write' in owner.permissions)}
                cap={**cap, 'today_conversation_ux': 1 if cap['today_marketing'] else 0}
                cap={**cap,"project_context_connected":bool(project_bridge and project_bridge.owner is owner)}
                cap={**cap,"development_handoffs":bool(development_handoffs and development_handoffs.owner is owner)}
                if native_ai and owner.id in native_ai.policy.value["owners"] and owner.role=="native":
                    cap={**cap,"native_ai":native_ai.status(owner)}
                return self.respond(200,cap)
            if path=="/api/project-context":
                if not project_bridge:raise PermissionError("Project connectors are not configured.")
                project_bridge.require_owner(owner)
                try:project_bridge.policy.check();active=True
                except PermissionError:active=False
                return self.respond(200,{**project_bridge.store.listing(),"connectors_active":active,
                    "sources":[{k:s[k] for k in ("id","kind","project_id")} for s in project_bridge.policy.sources.values()]})
            if path=="/api/brain-dump/ai/allowance":
                if not native_ai:raise PermissionError("Native AI is not separately authorized.")
                return self.respond(200,native_ai.status(owner))
            ai_match=re.fullmatch(r"/api/brain-dump/threads/([A-Za-z0-9_-]{1,80})/ai",path)
            if ai_match:
                if not native_ai:raise PermissionError("Native AI is not separately authorized.")
                status=native_ai.status(owner,ai_match[1])
                try:preview=native_ai.preview(owner,status["pending"],review_only=True) if status["pending"] else None
                except (PermissionError,BlockingIOError):
                    # Preserve the actual saved turn and request identity. Cancellation
                    # uses the existing revoke route; no refresh, recovery or resend here.
                    return self.respond(200,{"status":status,"preview":None,"stale_ticket":status["pending"],
                        "context_notice":"Prepared context is unavailable or changed. Cancel this request, then review again using your saved message. Nothing was sent automatically."})
                return self.respond(200,{"status":status,"preview":preview})
            if path.startswith("/api/learn/context"):
                if not cap["contextual_learn"]:raise RuntimeError("Contextual LEARN storage is not installed; no migration was performed.")
                if "/sources/build/" in path and not cap["build_read"]:raise PermissionError("BUILD context belongs to its read-only history owner.")
                if "/sources/brain_dump/" in path and owner.role!="native":raise PermissionError("Select the native source owner.")
                if path=="/api/learn/context/sources":
                    data=learning.sources(allow_native=owner.role=="native",allow_build=cap["build_read"])
                    return self.respond(200,{"brain_dumps":data["brain_dumps"] if owner.role=="native" else [],"projects":data["projects"] if cap["build_read"] else []})
                return super().do_GET()
            if path.startswith("/api/build/"):
                if not cap["build_read"]:raise PermissionError("Select the explicit ACC history owner for BUILD.")
                if path=="/api/build/projects":return self.respond(200,owner.db.list_build_projects())
                match=re.fullmatch(r"/api/build/projects/([A-Za-z0-9_-]{1,80})",path)
                if match:
                    project=owner.db.get_build_project(match[1])
                    project["private_read_only"]=True
                    project["git_connection"]={"status":"disabled","notice":"Connected access is disabled in private mode; saved consent decisions are unchanged."}
                    project["codex_connection"]={"status":"disabled","notice":"No connected discovery, refresh or ingestion was performed."}
                    if project["conversation"]:project["conversation"]["private_read_only"]=True
                    return self.respond(200,project)
                raise PermissionError("Connected BUILD endpoints are disabled.")
            match=re.fullmatch(r"/api/conversations/([A-Za-z0-9_-]{1,80})",path)
            if match:
                if owner.role!="history":raise PermissionError("Legacy/BUILD conversations belong to the history owner.")
                conversation=owner.db.get_conversation(match[1]);conversation["private_read_only"]=True
                return self.respond(200,conversation)
            if NATIVE_GET.fullmatch(path):
                if owner.role!="native":raise PermissionError("Choose the original native source owner.")
                return super().do_GET()
            if READING_GET.fullmatch(path):
                if not cap["reading"]:raise RuntimeError("Reading storage is not installed for this owner; no migration was performed.")
                return super().do_GET()
            if path=="/api/memory" and owner.role!="history":return self.respond(200,{"person":[],"business":[]})
            if path=="/api/learn" and owner.role!="history":return self.respond(200,[])
            if path.startswith("/api/learn/"):
                if owner.role!="history":raise PermissionError("Saved recommendations belong to the history owner.")
                return super().do_GET()
            if path in {"/api/sessions","/api/memory","/api/learn"} or re.fullmatch(r"/api/sessions/[A-Za-z0-9_-]{1,80}(?:/writing)?",path):
                if path.endswith("/writing") and not cap["writing"]:return self.respond(200,[])
                return super().do_GET()
            if DRAFT_GET.fullmatch(path):
                if not cap["writing"] and path=="/api/writing":return self.respond(200,[])
                if not cap["writing"]:raise KeyError()
                return super().do_GET()
            if SOURCE_GET.fullmatch(path):
                if ("long-posts" in path or path.startswith("/api/newsletter")) and owner.role!="native":
                    raise PermissionError("Choose the native owner containing these writing sources.")
                if ("long-posts" in path and not cap["long_storage"]) or ("newsletter" in path and not cap["newsletter_storage"]):
                    raise RuntimeError("This format storage is not installed for the selected owner.")
                if cap["writing_workspace"]!="full":raise RuntimeError("This owner has saved drafts only or writing storage is not installed.")
                if path=="/api/posts/brain-dumps" and owner.role=="native":
                    return self.respond(200,[s for s in ConversationWritingSources(owner.db).list() if s["kind"]=="brain_dump_v2"])
                return super().do_GET()
            if path=="/api/export":
                data={"scope":"selected-storage-owner","storage_owner":owner.id,"role":owner.role}
                if cap["writing"]:data["writing_drafts"]=WritingStore(owner.db).all()
                if cap["reading"]:data["reading_activities"]=ReadingStore(owner.db).export()
                if cap["contextual_learn"]:data["contextual_learning"]=learning.export()
                if owner.role=="native":data["brain_dump_v2"]=owner.native.export_brain_dump()
                if owner.role=="history":
                    data["sessions"]=[owner.db.get_session(s["id"]) for s in owner.db.list_sessions()]
                    data["learn_runs"]=owner.db.list_learn_runs()
                    data["build_projects"]=owner.db.list_build_projects()
                return self.respond(200,data)
            return self.respond(403,{"error":"Route is not available for the selected owner."})

        def mutate(self):
            return self.selected(lambda owner,cap:self.owner_mutate(urlparse(self.path).path,owner,cap))

        def ai_json(self):
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=600000 or self.headers.get_content_type()!="application/json":
                raise ValueError("Use a bounded JSON native AI request.")
            data=strict_json(self.rfile.read(size))
            if not isinstance(data,dict):raise ValueError("Expected an exact native AI request.")
            return data

        def owner_mutate(self,path,owner,cap):
            if path in {'/api/today/marketing/complete', '/api/today/marketing/start', '/api/today/marketing/undo'} and self.command == 'POST':
                if not today_marketing:raise PermissionError('TODAY marketing is not activated.')
                from .today_marketing import TodayMarketing
                service=TodayMarketing(owner, project_bridge)
                action = service.complete if path.endswith('/complete') else service.undo if path.endswith('/undo') else service.start
                return self.respond(200, action(self.ai_json()))
            handoff=re.fullmatch(r"/api/brain-dump/threads/([A-Za-z0-9_-]{1,80})/development-handoffs(?:/([A-Za-z0-9_-]{1,80})/review)?",path)
            if handoff and self.command=="POST":
                if not development_handoffs:raise PermissionError("Development handoffs are not activated.")
                development_handoffs.require_owner(owner)
                conversation,task=handoff.groups();data=self.ai_json()
                return self.respond(200,development_handoffs.review(conversation,task,data) if task else development_handoffs.create(conversation,data))
            if path=="/api/project-context/codex/event" and self.command=="POST":
                source=native_ai.codex_history if native_ai else None
                if not source or owner.id!=source.owner:raise PermissionError("Codex source is not configured for this owner.")
                data=self.ai_json()
                if set(data)!={"event","source_sha256","read_native_memory"} or type(data["read_native_memory"]) is not bool:
                    raise ValueError("Use one exact authorized Codex event.")
                history=source.history
                history.require(owner)
                if data["source_sha256"]!=history.policy.sha256:raise PermissionError("Codex source approval changed.")
                if data["read_native_memory"] and native_ai.policy.value.get("remember_native_history") is not True:
                    raise PermissionError("Sharing native memory requires its explicit daily-use policy.")
                result=publish_event(history,data["event"])
                if result.get("published") and development_handoffs and development_handoffs.owner is owner:
                    try:
                        result={**result,"development_handoff_linked":development_handoffs.capture_event(history,data["event"])}
                    except (PermissionError,BlockingIOError,ValueError,KeyError):
                        result={**result,"development_handoff_linked":False,
                                "handoff_notice":"Event retained as reported history; task linkage was refused."}
                if result.get("published") and result.get("speaker")=="user" and data["read_native_memory"]:
                    result={**result,"acc_memory":native_context(owner,data["event"]["prompt"])}
                history.require(owner)
                return self.respond(200,result)
            if path=="/api/project-context/notion" and self.command=="POST":
                if not native_ai or not native_ai.notion_context:raise PermissionError("Notion is not configured.")
                data=self.ai_json()
                if set(data)!={"action"}:raise ValueError("Choose one Notion connection action.")
                return self.respond(200,native_ai.notion_context.action(owner,data["action"]))
            if path=='/api/project-context/workspace' and self.command=='POST':
                if not native_ai or not native_ai.workspace_context:raise PermissionError('Project inspection is not configured.')
                data=self.ai_json()
                if data!={'action':'disconnect'}:raise ValueError('Only disconnect is available; new file access needs separate authorization.')
                return self.respond(200,native_ai.workspace_context.disconnect(owner))
            if path=="/api/project-context/history/refresh" and self.command=="POST":
                if not native_ai:raise PermissionError("Project history is not configured.")
                data=self.ai_json()
                if set(data)!={"reason"}:raise ValueError("Use one activity-triggered refresh request.")
                result={}
                for name,source in (("gita",native_ai.project_history),("codex",native_ai.codex_history)):
                    if source:
                        if owner.id!=source.owner:raise PermissionError("Shared context belongs to another owner.")
                        try:result[name]=source.history.request_refresh(owner,data["reason"])
                        except PermissionError:result[name]={"requested":False,"available":False}
                return self.respond(200,{"sources":result,"collection_performed":False,
                    "notice":"Refresh requested on use. A source publisher must deliver it; queued does not mean current."})
            if path=="/api/project-context/history/revoke" and self.command=="POST":
                data=self.ai_json()
                if set(data)-{"revoke","source"} or data.get("revoke") is not True or data.get("source","gita") not in {"gita","codex"}:
                    raise ValueError("Explicit source withdrawal is required.")
                source=(native_ai.codex_history if data.get("source")=="codex" else native_ai.project_history) if native_ai else None
                if not source:raise PermissionError("This history source is not configured.")
                return self.respond(200,source.history.revoke(owner))
            if path=="/api/brain-dump/ai/subscription" and self.command=="POST":
                from .subscription_ai import SubscriptionAI
                if not isinstance(native_ai,SubscriptionAI):raise PermissionError("Subscription billing is not configured.")
                return self.respond(200,native_ai.connection_action(owner,self.ai_json()))
            action_review=re.fullmatch(r"/api/brain-dump/threads/([A-Za-z0-9_-]{1,80})/business-actions/([A-Za-z0-9_-]{1,80})/review",path)
            if action_review and self.command=='POST':
                from .today_actions import TodayActions
                return self.respond(200,TodayActions(owner).review(*action_review.groups(),self.ai_json()))
            project_review=re.fullmatch(r"/api/project-context/proposals/([A-Za-z0-9_-]{1,80})/review",path)
            if project_review and self.command=="POST":
                if not project_bridge:raise PermissionError("Project connectors are not configured.")
                project_bridge.require_owner(owner)
                return self.respond(200,project_bridge.store.review(project_review[1],self.ai_json()))
            if path=="/api/brain-dump/ai/allowance" and self.command=="POST":
                if not native_ai:raise PermissionError("Native AI is not separately authorized.")
                native_ai.require_owner(owner)
                data=self.ai_json()
                if set(data)!={"revoke"} or data["revoke"] is not True:raise ValueError("Explicit allowance withdrawal is required.")
                native_ai.revoke_allowance()
                return self.respond(200,{"revoked":True})
            ai_match=re.fullmatch(r"/api/brain-dump/threads/([A-Za-z0-9_-]{1,80})/ai/(prepare|send|revoke)",path)
            if ai_match and self.command=="POST":
                if not native_ai:raise PermissionError("Native AI is not separately authorized.")
                native_ai.require_owner(owner)
                data=self.ai_json()
                return self.respond(200,getattr(native_ai,ai_match[2])(owner,ai_match[1],data))
            if path.startswith("/api/learn/context"):
                if not cap["contextual_learn"] or not cap["contextual_learn_write"]:raise PermissionError("Contextual LEARN storage and a separately approved write scope are required.")
                data=self.ai_json()
                source=data.get("source")
                if isinstance(source,dict) and source.get("type")=="build" and not cap["build_read"]:
                    raise PermissionError("Original BUILD history is read-only; cross-owner LEARN context is not authorized.")
                from .learn_context_http import post_route
                return self.respond(200,post_route(learning,path,data))
            if path.startswith(("/api/build","/api/conversations")):
                raise PermissionError("BUILD and legacy mutations are disabled; existing consent cannot be bypassed.")
            if self.command=="POST" and NATIVE_POST.fullmatch(path):
                if owner.role!="native" or not cap["native_write"]:raise PermissionError("Native write access is not approved for this owner.")
                return super().mutate()
            if self.command=="POST" and READING_POST.fullmatch(path):
                if not cap["reading"] or not cap["reading_write"]:raise PermissionError("Reading writes are not approved or installed for this owner.")
                return super().mutate()
            if self.command=="PATCH" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}",path) or self.command=="POST" and re.fullmatch(r"/api/writing/[A-Za-z0-9_-]{1,80}/duplicate",path):
                if not cap["writing"] or not cap["writing_write"]:raise PermissionError("Draft editing is not approved for this owner.")
                return super().mutate()
            if self.command=="POST" and path in {"/api/long-posts","/api/newsletter","/api/newsletter/prepare"}:
                feature="long_storage" if path=="/api/long-posts" else "newsletter_storage"
                if owner.role!="native" or not cap[feature] or cap["writing_workspace"]!="full" or not cap["writing_write"]:
                    raise PermissionError("This native owner needs the complete format storage and its approved writing scope.")
                if path=="/api/newsletter/prepare":return super().mutate()
                service=long_posts if feature=="long_storage" else newsletter
                if service.mock_provider is None and service.evaluation is None:
                    raise PermissionError("AI writing is disabled; no provider call, batch or substitute draft was made.")
                return super().mutate()
            if self.command=="POST" and path=="/api/writing-generation":
                if owner.role!="native" or cap["writing_workspace"]!="full" or not cap["writing_write"]:
                    raise PermissionError("Native writing storage and its existing write scope are required.")
                # Test-owned transport only. No request parameter or normal startup
                # can enable scripted results or bypass separate provider approval.
                if writing_mock_provider is None and not generation.real_evaluation:raise PermissionError("Short Posts AI is disabled; no provider call or substitute draft was made.")
                data=self.ai_json()
                if not isinstance(data.get("source"),dict) or data["source"].get("type")!="brain_dump_conversation":
                    raise ValueError("Choose this owner's native conversation source.")
                return self.respond(200,generation.generate(data))
            if self.command=="POST" and SOURCE_POST.fullmatch(path):
                if "long-posts" in path and (owner.role!="native" or not cap["long_storage"]):raise PermissionError("Complete Long Post storage is not installed for this native owner.")
                if cap["writing_workspace"]!="full" or not cap["writing_write"]:raise PermissionError("Writing permissions cannot be changed for this owner.")
                permission=re.fullmatch(r"/api/posts/brain-dumps/([A-Za-z0-9_-]{1,80})/permission",path)
                if permission and owner.role=="native":
                    data=self.ai_json()
                    if data.get("allow_content") is True and "reviewed_source_hash" not in data:
                        raise ValueError("Review the exact native user messages before granting POSTS permission.")
                    return self.respond(200,ConversationWritingSources(owner.db).authorize(permission[1],data))
                return super().mutate()
            raise PermissionError("Generation, ingestion and unapproved mutations are disabled.")
    return Handler
