"""Explicit backup, additive activation, then migration-free private ACC startup.

No command has a default database. Real-data use requires separate founder approval.
"""
import argparse
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


class PrivateServer(ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = False
    block_on_close = True

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(10)
        return connection, address

    def server_bind(self):
        import socket
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        return super().server_bind()


def main_owners(args):
    # Allowance metadata can import existing provider classes. Suppress dotenv
    # and inherited generic credentials BEFORE those imports, not just at serve.
    from contextlib import ExitStack
    from unittest.mock import patch
    import os
    exists=Path.exists
    with ExitStack() as bootstrap:
        bootstrap.enter_context(patch.object(Path,"exists",lambda p:False if p.name==".env" else exists(p)))
        bootstrap.enter_context(patch.dict(os.environ,{"ACC_AI_MODE":"offline","ACC_SOCIAL_PROVIDER":"disabled",
            "OPENAI_API_KEY":"","SOCIALDATA_API_KEY":"","OPENAI_MODEL":"offline-only"}))
        return _main_owners_impl(args)


def _main_owners_impl(args):
    # Parse allowlisted metadata only. No DB/config import until the exact manifest
    # is approved and the four-store offline guard is installed.
    from src.owner_config import load_json,validate_manifest,manifest_summary,digest
    manifest=validate_manifest(load_json(args.manifest))
    if args.command=="owners-check":
        print(json.dumps(manifest_summary(manifest),indent=2))
        return
    if args.approve_manifest!=digest(manifest):
        raise RuntimeError("Approval must match this exact four-owner manifest.")
    ai_policy=None
    subscription=bool(getattr(args,"subscription_policy",None) or getattr(args,"approve_subscription",None)
                      or getattr(args,"initialize_subscription_ledger",False))
    if subscription and (args.native_ai_policy or args.approve_native_ai or args.initialize_native_ai_ledger):
        raise RuntimeError("Select subscription billing or an API allowance explicitly; fallback/mixed billing is prohibited.")
    if subscription:
        if not args.subscription_policy or not args.approve_subscription:
            raise RuntimeError("Subscription use needs a separate exact authorization digest.")
        from src.subscription_ai import SubscriptionPolicy
        ai_policy=SubscriptionPolicy(load_json(args.subscription_policy),reader=lambda:load_json(args.subscription_policy))
        if digest(ai_policy.terms())!=args.approve_subscription or ai_policy.value["manifest_sha256"]!=digest(manifest):
            raise RuntimeError("Subscription policy/owner manifest differs from its approval.")
        native_ids={s["id"] for s in manifest["owners"] if s["role"]=="native"}
        if not set(ai_policy.value["owners"])<=native_ids or ai_policy.runtime_home.is_relative_to(ROOT):
            raise RuntimeError("Use an approved native owner and a separate private Codex runtime home.")
        ai_policy.active()
    if args.native_ai_policy or args.approve_native_ai or args.initialize_native_ai_ledger:
        if not args.native_ai_policy or not args.approve_native_ai:
            raise RuntimeError("Native AI needs a separately approved exact policy digest.")
        from src.native_ai import Policy
        ai_policy=Policy(load_json(args.native_ai_policy))
        if digest(ai_policy.terms())!=args.approve_native_ai or ai_policy.value["manifest_sha256"]!=digest(manifest):
            raise RuntimeError("Native allowance policy/owner manifest differs from its approval.")
        native_ids={s["id"] for s in manifest["owners"] if s["role"]=="native"}
        if not set(ai_policy.value["owners"])<=native_ids:raise RuntimeError("AI owner must be a reviewed native source.")
        ai_policy.active()
    project_evidence=None
    if args.today_evidence or args.approve_today_evidence:
        if not args.today_evidence or not args.approve_today_evidence or not ai_policy:
            raise RuntimeError("TODAY context needs its exact separate evidence approval and native AI allowance.")
        from src.today_project_context import load_project_evidence
        project_evidence=load_project_evidence(load_json(args.today_evidence),args.approve_today_evidence,digest(manifest),
            source_root=ROOT,plan_reader=lambda:load_json(args.today_evidence))
        if project_evidence.owner not in ai_policy.value["owners"]:
            raise RuntimeError("TODAY evidence owner is outside the native allowance.")
    learn_policy=None
    if args.learn_ai_policy or args.approve_learn_ai or args.initialize_learn_ai_ledger:
        if not args.learn_ai_policy or not args.approve_learn_ai:
            raise RuntimeError("LEARN AI needs a separately approved exact policy digest.")
        from src.learn_ai import LearnPolicy
        learn_policy=LearnPolicy(load_json(args.learn_ai_policy))
        if digest(learn_policy.terms())!=args.approve_learn_ai or learn_policy.value["manifest_sha256"]!=digest(manifest):
            raise RuntimeError("LEARN allowance or owner manifest differs from approval.")
        if ai_policy and (learn_policy.ledger==ai_policy.ledger or learn_policy.value["allowance_id"]==ai_policy.value["allowance_id"]):
            raise RuntimeError("Native and LEARN allowances must remain separate.")
        learn_policy.active()
    posts_plan=None
    if args.posts_ai_policy or args.approve_posts_ai:
        if not args.posts_ai_policy or not args.approve_posts_ai:
            raise RuntimeError("POSTS needs a separately approved exact activation plan.")
        from src.owner_writing import PostsActivation
        posts_plan=PostsActivation(load_json(args.posts_ai_policy),digest(manifest))
        if digest(posts_plan.terms())!=args.approve_posts_ai:raise RuntimeError("POSTS activation differs from approval.")
        if any(posts_plan.ledger==p.ledger or posts_plan.ledger==p.key_file for p in (ai_policy,learn_policy) if p):
            raise RuntimeError("Provider allowances must remain separate.")
    bridge_policy=None
    if getattr(args,"project_bridge_policy",None) or getattr(args,"approve_project_bridge_policy",None):
        if not args.project_bridge_policy or not args.approve_project_bridge_policy:
            raise RuntimeError("Project connectors need an exact separately approved policy.")
        from src.project_bridge import BridgePolicy
        bridge_policy=BridgePolicy(load_json(args.project_bridge_policy),args.approve_project_bridge_policy,digest(manifest),
            reader=lambda:load_json(args.project_bridge_policy))
    history_policy=None
    if getattr(args,"gita_history_policy",None) or getattr(args,"approve_gita_history",None):
        if not args.gita_history_policy or not args.approve_gita_history or not ai_policy:
            raise PermissionError("Gita history needs its exact source authorization and conversation backend.")
        from src.project_history import HistoryPolicy
        history_policy=HistoryPolicy(load_json(args.gita_history_policy),args.approve_gita_history,digest(manifest),
            reader=lambda:load_json(args.gita_history_policy))
        if history_policy.value["owner"] not in ai_policy.value["owners"]:
            raise PermissionError("Gita history is outside the selected native owner.")
        if history_policy.value["source_kind"]!="chatgpt_project":raise PermissionError("The Gita source must retain its actual ChatGPT identity.")
    codex_history_policy=None
    if getattr(args,"codex_history_policy",None) or getattr(args,"approve_codex_history",None):
        if not args.codex_history_policy or not args.approve_codex_history or not ai_policy:
            raise PermissionError("Codex events need an exact source authorization and conversation backend.")
        from src.project_history import HistoryPolicy
        codex_history_policy=HistoryPolicy(load_json(args.codex_history_policy),args.approve_codex_history,digest(manifest),
            reader=lambda:load_json(args.codex_history_policy))
        if codex_history_policy.value["owner"] not in ai_policy.value["owners"] or codex_history_policy.value["source_kind"]!="codex_project":
            raise PermissionError("Codex events must retain the selected native owner and integrated-project source.")
    notion_policy=None
    if getattr(args,"notion_context_policy",None) or getattr(args,"approve_notion_context",None):
        if not args.notion_context_policy or not args.approve_notion_context or not subscription or args.port!=8012:
            raise PermissionError("Notion needs its exact source authorization, subscription backend and reviewed local callback port.")
        from src.project_history import HistoryPolicy
        notion_policy=HistoryPolicy(load_json(args.notion_context_policy),args.approve_notion_context,digest(manifest),
            reader=lambda:load_json(args.notion_context_policy))
        if notion_policy.value["owner"] not in ai_policy.value["owners"] or notion_policy.value["source_kind"]!="notion_workspace":
            raise PermissionError("Notion must retain its workspace and selected native owner identity.")
    handoff_policy=None
    if getattr(args,"development_handoff_policy",None) or getattr(args,"approve_development_handoff",None):
        if not args.development_handoff_policy or not args.approve_development_handoff or not codex_history_policy:
            raise PermissionError("Development handoffs need an exact policy approval and existing Codex return source.")
        from src.development_handoffs import HandoffPolicy
        handoff_policy=HandoffPolicy(load_json(args.development_handoff_policy),args.approve_development_handoff,digest(manifest),
            reader=lambda:load_json(args.development_handoff_policy))
        if handoff_policy.value["owner"]!=codex_history_policy.value["owner"]:
            raise PermissionError("The handoff and Codex return source must share one native owner.")
        if handoff_policy.value["codex_source_sha256"]!=codex_history_policy.sha256:
            raise PermissionError("The handoff must pin the exact approved Codex return source policy.")
    workspace_policy=None
    if getattr(args,'workspace_context_policy',None) or getattr(args,'approve_workspace_context',None):
        if not args.workspace_context_policy or not args.approve_workspace_context or not subscription:
            raise PermissionError('Read-only project inspection needs its exact source authorization and subscription backend.')
        from src.project_history import HistoryPolicy
        workspace_policy=HistoryPolicy(load_json(args.workspace_context_policy),args.approve_workspace_context,digest(manifest),
            reader=lambda:load_json(args.workspace_context_policy))
        if workspace_policy.value['owner'] not in ai_policy.value['owners'] or workspace_policy.value['source_kind']!='worktree_files':
            raise PermissionError('Project inspection must bind the selected native owner and exact integrated worktree.')
    receipts=[load_json(s["receipt"]) for s in manifest["owners"]]
    backups=[r["backup"] for r in receipts]
    from tools.private_owners_runtime import offline_runtime
    with offline_runtime([s["source"] for s in manifest["owners"]],backups=backups,allow_native_ai=ai_policy is not None or learn_policy is not None or posts_plan is not None,
                         writing_ledgers=() if posts_plan is None else (posts_plan.ledger,),allow_notion=notion_policy is not None):
        from src.storage_owners import OwnerRegistry
        from src.owner_routes import make_owner_handler
        if not 1024<=args.port<=65535:raise ValueError("Use an explicit loopback port.")
        host=PrivateServer(("127.0.0.1",args.port),BaseHTTPRequestHandler)
        try:
            registry=OwnerRegistry.open_approved(manifest)
            project_bridge=None
            if bridge_policy:
                from src.project_bridge import ProjectBridge
                owner=registry.owners.get(bridge_policy.value["owner"])
                if not owner:raise PermissionError("The business owner is absent from this manifest.")
                project_bridge=ProjectBridge(owner,bridge_policy)
                if ai_policy:
                    if owner.id not in ai_policy.value["owners"]:raise PermissionError("Business context is outside the native AI owner scope.")
                    from src.project_business_evidence import ProjectBusinessEvidence
                    project_evidence=ProjectBusinessEvidence(project_bridge,base=project_evidence)
            native_ai=None
            project_history=None
            codex_history=None
            notion_context=None
            workspace_context=None
            if workspace_policy:
                from src.project_history import ProjectHistory
                from src.workspace_context import WorkspaceContext
                workspace_context=WorkspaceContext(ProjectHistory(registry.owners[workspace_policy.value['owner']],workspace_policy))
            if history_policy:
                from src.project_history import ProjectHistory
                from src.project_history_evidence import ProjectHistoryEvidence
                project_history=ProjectHistoryEvidence(ProjectHistory(registry.owners[history_policy.value["owner"]],history_policy))
            if codex_history_policy:
                from src.project_history import ProjectHistory
                from src.project_history_evidence import ProjectHistoryEvidence
                codex_history=ProjectHistoryEvidence(ProjectHistory(registry.owners[codex_history_policy.value["owner"]],codex_history_policy))
            if ai_policy:
                from src.native_ai import AllowanceLedger,NativeAI
                from tools.private_owners_runtime import native_provider_network
                if args.initialize_native_ai_ledger or getattr(args,"initialize_subscription_ledger",False):AllowanceLedger.create(ai_policy)
                if subscription:
                    if notion_policy:
                        from src.notion_context import NotionContext,NotionMCP,CredentialStore
                        from src.project_history import ProjectHistory
                        from tools.private_owners_runtime import notion_context_network
                        notion_context=NotionContext(ProjectHistory(registry.owners[notion_policy.value["owner"]],notion_policy),
                            NotionMCP(CredentialStore(notion_policy.value["credential_store"],notion_policy.value.get('credential_binding_sha256',notion_policy.sha256))),network_scope=notion_context_network)
                    from src.subscription_ai import SubscriptionAI
                    from src.codex_plan_runtime import CodexPlanRuntime
                    native_ai=SubscriptionAI(ai_policy,AllowanceLedger(ai_policy),CodexPlanRuntime(ai_policy),project_evidence=project_evidence,project_history=project_history,codex_history=codex_history,notion_context=notion_context,workspace_context=workspace_context)
                else:
                    native_ai=NativeAI(ai_policy,AllowanceLedger(ai_policy),network_scope=native_provider_network,project_evidence=project_evidence,project_history=project_history,codex_history=codex_history)
            learn_ai=None
            if learn_policy:
                from src.learn_ai import LearnAI
                from src.native_ai import AllowanceLedger
                from tools.private_owners_runtime import native_provider_network
                if args.initialize_learn_ai_ledger:AllowanceLedger.create(learn_policy)
                learn_ai=LearnAI(learn_policy,AllowanceLedger(learn_policy),network_scope=native_provider_network)
            short_evaluations={}
            if posts_plan:
                from src.owner_writing import OwnerEvaluation,scoped_connection_factory
                from src.writing_evaluation import AttemptLedger
                from tools.private_owners_runtime import native_provider_network
                owner=registry.owners.get(posts_plan.value["owner"])
                if not owner or owner.role!="native" or not owner.capabilities()["writing_write"]:
                    raise RuntimeError("POSTS activation owner lacks its existing writing scope.")
                if posts_plan.ledger in [Path(p).resolve() for p in backups] or posts_plan.ledger in [o.db.path.resolve() for o in registry.owners.values()]:
                    raise RuntimeError("A writing allowance must never overwrite owner or backup data.")
                short_evaluations[owner.id]=OwnerEvaluation(owner.db,AttemptLedger(posts_plan.ledger,posts_plan.policy),posts_plan,
                    connection_factory=scoped_connection_factory(native_provider_network))
            development_handoffs=None
            if handoff_policy:
                from src.development_handoffs import DevelopmentHandoffs
                development_handoffs=DevelopmentHandoffs(registry.owners[handoff_policy.value["owner"]],handoff_policy)
            host.RequestHandlerClass=make_owner_handler(registry,native_ai=native_ai,learn_ai=learn_ai,short_evaluations=short_evaluations,project_bridge=project_bridge,
                development_handoffs=development_handoffs, today_marketing=getattr(args, 'today_marketing', False))
            print(f"PRIVATE OWNERS ACC: http://127.0.0.1:{args.port}/#history",flush=True)
            print("Native AI requires exact-request consent; all other AI, ingestion and BUILD mutations remain disabled." if native_ai else "Select an explicit owner. AI/ingestion and BUILD mutations are disabled.",flush=True)
            if learn_ai:print("LEARN has a separate bounded allowance; each exact question/search transmission requires explicit consent.",flush=True)
            host.serve_forever()
        finally:
            if subscription and 'native_ai' in locals() and native_ai:native_ai.runtime.close()
            host.server_close()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    backup = commands.add_parser("backup", help="After approval only: consistent backup and exact activation plan")
    backup.add_argument("--db", required=True)
    backup.add_argument("--backup", required=True)
    backup.add_argument("--manifest", required=True)
    backup.add_argument("--approve-backup", action="store_true", required=True)
    activation = commands.add_parser("activate", help="After plan approval only: additive transaction")
    activation.add_argument("--manifest", required=True)
    activation.add_argument("--receipt", required=True)
    activation.add_argument("--approve-plan", required=True)
    serve = commands.add_parser("serve", help="No migration/recovery; requires committed activation receipt")
    serve.add_argument("--receipt", required=True)
    serve.add_argument("--port", required=True, type=int)
    serve.add_argument("--approve-private-use", action="store_true", required=True)
    check = commands.add_parser("owners-check", help="Validate explicit owner metadata without opening databases")
    check.add_argument("--manifest", required=True)
    owners = commands.add_parser("serve-owners", help="Requires new separately approved four-owner access receipts")
    owners.add_argument("--manifest", required=True)
    owners.add_argument("--approve-manifest", required=True)
    owners.add_argument("--port", required=True, type=int)
    owners.add_argument("--approve-private-use", required=True, action="store_true")
    owners.add_argument('--today-marketing', action='store_true', help='Separately approved conversation-first TODAY activation; no migration')
    owners.add_argument("--today-evidence")
    owners.add_argument("--approve-today-evidence")
    owners.add_argument("--native-ai-policy")
    owners.add_argument("--approve-native-ai")
    owners.add_argument("--initialize-native-ai-ledger",action="store_true")
    owners.add_argument("--subscription-policy")
    owners.add_argument("--approve-subscription")
    owners.add_argument("--gita-history-policy")
    owners.add_argument("--approve-gita-history")
    owners.add_argument("--codex-history-policy")
    owners.add_argument("--approve-codex-history")
    owners.add_argument("--notion-context-policy")
    owners.add_argument("--approve-notion-context")
    owners.add_argument('--workspace-context-policy')
    owners.add_argument('--approve-workspace-context')
    owners.add_argument('--development-handoff-policy')
    owners.add_argument('--approve-development-handoff')
    owners.add_argument("--initialize-subscription-ledger",action="store_true")
    owners.add_argument("--learn-ai-policy")
    owners.add_argument("--approve-learn-ai")
    owners.add_argument("--initialize-learn-ai-ledger",action="store_true")
    owners.add_argument("--posts-ai-policy")
    owners.add_argument("--approve-posts-ai")
    owners.add_argument("--project-bridge-policy")
    owners.add_argument("--approve-project-bridge-policy")
    args = parser.parse_args(argv)
    if args.command in {"owners-check", "serve-owners"}:
        return main_owners(args)
    # No src/config import or SQLite connection before explicit command approval.
    if args.command == "backup":
        source, extra = Path(args.db).absolute(), Path(args.backup).absolute()
    else:
        metadata = json.loads(Path(args.manifest if args.command == "activate" else args.receipt).read_text(encoding="utf8"))
        source = Path(metadata["source"]).absolute()
        extra = Path(metadata["backup"]).absolute() if args.command == "activate" else None
    from tools.shared_writing_runtime import offline_runtime
    with offline_runtime(source, evaluation_ledger=extra):
        from src.private_storage import backup_plan, activate, PrivateDatabase
        if args.command == "backup":
            plan = backup_plan(source, args.backup, args.manifest)
            print("Backup verified. Review the manifest; no source migration performed.", flush=True)
            print("Approval digest: " + plan["plan_sha256"], flush=True)
        elif args.command == "activate":
            activate(args.manifest, args.approve_plan, args.receipt)
            print("Additive activation committed; no server or provider started.", flush=True)
        else:
            if not 1024 <= args.port <= 65535:
                raise ValueError("Use an explicit loopback port between 1024 and 65535.")
            # Occupied port cannot cause a database open or migration.
            host = PrivateServer(("127.0.0.1", args.port), BaseHTTPRequestHandler)
            try:
                database = PrivateDatabase(args.receipt)
                from tools.private_acc_host import make_handler
                host.RequestHandlerClass = make_handler(database)
                print(f"PRIVATE OFFLINE ACC: http://127.0.0.1:{args.port}/#learn", flush=True)
                print("POSTS and reading only. Native V2/BUILD writes, providers and ingestion disabled.", flush=True)
                host.serve_forever()
            finally:
                host.server_close()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        print("Private ACC refused: " + str(exc), file=sys.stderr)
        raise SystemExit(1)
