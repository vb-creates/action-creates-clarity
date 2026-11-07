"""Prepare ONE conditional ACC/Codex/Notion release for review; never activate.

Reads the exact current control manifest/receipts, not databases, Git, auth,
journals or process metadata. Writes exclusively inside a new workspace review
directory. The installer must check live identity/preservation after approval.
"""
import argparse
import copy
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).absolute().parent.parent
PRIVATE=Path(r"C:\Users\Vaibhav\Documents\ACC-Private")
OLD=PRIVATE/"access/daily-use-20261031-r1"
NAME="daily-context-20261031-r1"
CONTROL=PRIVATE/"access"/NAME
OLD_MANIFEST="bac7d2a16a04ebca0420b7cc3f2f624173781095c2d1425cc224337a172cf7ed"
OLD_SCHEMA="c6cf892cfdb5a14485a8e79303f098ba1749146554d5262faa7fe742c2e7495e"
NEW_SCHEMA="ba27870528c9e0c7e35bc8fbd00cea52bf7868877b84da637dc4e1f81e23bea3"
CHANGED=set("src/brain_dump_memory.py src/native_ai.py src/native_brain_dump.py src/notion_context.py src/owner_routes.py src/private_storage.py src/project_history.py src/project_history_evidence.py src/static/app.js src/static/native-brain-dump.js src/subscription_ai.py src/today_context.py src/today_project_context.py tools/acc_context_hook.py tools/acc_live_context_hook.py tools/private_acc.py tools/private_owners_runtime.py".split())


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review-dir",required=True)
    parser.add_argument("--codex-bootstrap",required=True,help="Exact already-retrieved integrated-thread handoff; no new history retrieval")
    args=parser.parse_args(argv)
    review=Path(args.review_dir).absolute()
    if not review.is_relative_to(ROOT/".test-tmp") or review.exists():
        raise RuntimeError("Use a new workspace-only .test-tmp review directory; never overwrite controls.")
    sys.path.insert(0,str(ROOT));exists=Path.exists
    with patch.object(Path,"exists",lambda p:False if p.name==".env" else exists(p)),patch.dict(os.environ,
        {"ACC_AI_MODE":"offline","ACC_SOCIAL_PROVIDER":"disabled","OPENAI_API_KEY":"","SOCIALDATA_API_KEY":""}):
        from src.owner_config import load_json,digest
        from src.private_storage import code_hashes
        from src.project_history import HistoryPolicy,SCHEMA,CODEX_PROJECT
        from src.connected_context_security import validate_transcript_text
        from src.subscription_ai import SubscriptionPolicy
        original=load_json(OLD/"ownership-approved.json")
        if digest(original)!=OLD_MANIFEST:raise RuntimeError("The approved current manifest changed; stop.")
        before=load_json(OLD/"subscription-policy.json")
        if before["version"]!=2 or before["experience"]!="daily" or before["owners"]!=["native-later"]:
            raise RuntimeError("The existing daily-use allowance is not the reviewed source.")
        pins=code_hashes();manifest=copy.deepcopy(original);receipts={}
        for spec in manifest["owners"]:
            old=load_json(spec["receipt"])
            if digest({k:v for k,v in old.items() if k!="receipt_sha256"})!=old["receipt_sha256"] or old["receipt_sha256"]!=spec["receipt_sha256"]:
                raise RuntimeError("An existing receipt differs from its approved binding.")
            if {key for key in pins.keys()|old["code_hashes"].keys() if pins.get(key)!=old["code_hashes"].get(key)}!=CHANGED:
                raise RuntimeError("Unreviewed code dependency change; stop.")
            new={**old,"code_hashes":pins}
            if spec["id"]=="native-later":
                if old["schema_sha256"]!=OLD_SCHEMA or "project_history_write" in old["permissions"]:
                    raise RuntimeError("The existing native schema/scope differs; no automatic repair.")
                new={**new,"permissions":sorted([*old["permissions"],"project_history_write"]),"schema_sha256":NEW_SCHEMA}
            new["receipt_sha256"]=digest({k:v for k,v in new.items() if k!="receipt_sha256"})
            spec.update(receipt=str(CONTROL/(spec["id"]+"-receipt.json")),receipt_sha256=new["receipt_sha256"])
            receipts[spec["id"]]=new
        manifest_sha=digest(manifest)
        subscription={**before,"version":3,"remember_native_history":True,"manifest_sha256":manifest_sha,
            "ledger":str(PRIVATE/"allowances"/NAME/"allowance.json")}
        policy=SubscriptionPolicy(subscription)
        base={"version":1,"owner":"native-later","manifest_sha256":manifest_sha,"project_owner":"history",
            "project_id":"c3be0a7e-e345-474e-8142-b49c8dbd5882","authorization_revision":1,
            "purpose":"today_project_context","enabled":True,"expires_at":before["expires_at"],
            "automatic_use":True,"refresh_mode":"on_demand"}
        codex={**base,"source_id":"acc-codex-daily-20261031-r1","source_kind":"codex_project",
            "source_project_id":CODEX_PROJECT,"worktree":str(ROOT)}
        notion={**base,"source_id":"acc-notion-daily-20261031-r1","source_kind":"notion_workspace",
            "source_project_id":"886ce37f-520f-45a7-aedf-c40b036ff0ff","worktree":None,
            "credential_store":str(PRIVATE/"credentials/notion-acc-context-r1.dpapi")}
        for value in (codex,notion):HistoryPolicy(value,digest(value),manifest_sha,reader=lambda v=value:v)
        seed_path=Path(args.codex_bootstrap).absolute()
        if not seed_path.is_relative_to(ROOT/".test-tmp"):raise RuntimeError("Use only the specifically staged source handoff.")
        seed=load_json(seed_path)
        if (seed.get("source")!="previously_retrieved_supported_Codex_read_thread" or seed["thread"]["id"]!="01a18632-b47f-7322-964d-8571f8b526ca"
                or os.path.normcase(seed["thread"]["cwd"])!=os.path.normcase(str(ROOT)) or len(seed["messages"])!=1):
            raise RuntimeError("The bootstrap is not the exact integrated-thread bounded handoff.")
        from datetime import datetime,timezone
        updated=datetime.fromtimestamp(seed["thread"]["updatedAt"],timezone.utc).isoformat()
        thread=seed["thread"]
        messages=[]
        for item in seed["messages"]:
            validate_transcript_text(item["text"])
            if item["speaker"]!="assistant" or len(item["text"])>10000:raise RuntimeError("Only the bounded original final handoff is reviewed.")
            messages.append({**item,"text_sha256":hashlib.sha256(item["text"].encode()).hexdigest(),"withheld":False,"truncated":False})
        bootstrap=[{"operation":"inventory","data":{"project_id":CODEX_PROJECT,"scope":"recent_listing","exhausted":False,"threads":[
            {"thread_id":thread["id"],"title":thread["title"],"project_id":CODEX_PROJECT,"updated_at":updated}]}},
            {"operation":"page","data":{"project_id":CODEX_PROJECT,"thread_id":thread["id"],"cursor":"supported-final-handoff",
                "next_cursor":None,"has_more":False,"source_updated_at":updated,"messages":messages,"character_limit":10000,
                "attachments_excluded":True,"source_extent":"captured_event"}},
            {"operation":"sync_status","data":{"status":"partial","detail":"Historical integrated-thread final handoff delivered by supported history tool; not live hooks, full history or independent product verification."}}]
        publisher=(ROOT/"tools/acc_live_context_hook.py").read_bytes()
        publisher_sha=hashlib.sha256(publisher).hexdigest()
        command=subprocess.list2cmdline([r"C:\Python314\python.exe","-I","-B",str(CONTROL/"acc_live_context_hook.py"),
            "--manifest-sha256",manifest_sha,"--source-sha256",digest(codex),"--publisher-sha256",publisher_sha,
            "--owner","native-later","--worktree",str(ROOT)])
        hooks={"description":"Integrated ACC only: publish actual Codex prompts/final replies; inject bounded same-owner ACC user memory.",
            "hooks":{event:[{"hooks":[{"type":"command","command":command,"timeout":15,"additionalContextLimit":8000}]}]
                     for event in ("UserPromptSubmit","Stop")}}
        hook_file=ROOT/".codex/hooks.json"
        if hook_file.exists():raise RuntimeError("Project hooks already exist; prepare a preservation merge before activation.")
        config_file=ROOT/".codex/config.toml"
        config_sha=hashlib.sha256(config_file.read_bytes()).hexdigest() if config_file.is_file() else None
        bridge=load_json(OLD/"project-bridge-policy.json")
        bridge={**bridge,"manifest_sha256":manifest_sha} # Preserve expired source permissions; do not renew.
        launch=[r"C:\Python314\python.exe","-I","-B",str(ROOT/"tools/private_acc.py"),"serve-owners",
            "--manifest",str(CONTROL/"ownership-approved.json"),"--approve-manifest",manifest_sha,"--port","8012","--approve-private-use",
            "--subscription-policy",str(CONTROL/"subscription-policy.json"),"--approve-subscription",digest(policy.terms()),
            "--codex-history-policy",str(CONTROL/"codex-context-policy.json"),"--approve-codex-history",digest(codex),
            "--notion-context-policy",str(CONTROL/"notion-context-policy.json"),"--approve-notion-context",digest(notion),
            "--project-bridge-policy",str(CONTROL/"project-bridge-policy.json"),"--approve-project-bridge-policy",digest(bridge)]
        plan={"version":1,"state":"review_only_not_installed","name":NAME,"source_manifest_sha256":OLD_MANIFEST,
            "preparation_tool_sha256":hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "manifest_sha256":manifest_sha,"code_map_sha256":digest(pins),"changed_dependencies":sorted(CHANGED),
            "subscription_terms_sha256":digest(policy.terms()),"codex_source_sha256":digest(codex),"notion_source_sha256":digest(notion),
            "service":{"listener":"127.0.0.1:8012","current_pid":"must freshly verify after approval; never assume historical PID","launch_argv":launch,"maximum_restarts":1,"automatic_retries":0},
            "schema":{"owner":"native-later","before":OLD_SCHEMA,"after":NEW_SCHEMA,"statements":list(SCHEMA),"user_version":9,
                "preserve_all_existing_rows_objects":True,"other_owner_schema_changes":False},
            "allowance":{"source_ledger":before["ledger"],"new_ledger":subscription["ledger"],"same_allowance_id":before["allowance_id"],
                "same_max_attempts":before["max_attempts"],"same_expiry":before["expires_at"],
                "migration":"At activation copy all current tickets/revocation/spent states exactly; rebind only terms hash. Never reset spent attempts."},
            "hooks":{"target":str(hook_file),"expected_absent":True,"project_config_sha256":config_sha,
                "publisher":str(CONTROL/"acc_live_context_hook.py"),"publisher_sha256":publisher_sha,
                "transport":"Bounded loopback POST into the running approved service. No per-event owner receipt reopening against mutable development code.",
                "trust":"Official Codex hook review/trust required. Do not forge trust or edit private trust storage.",
                "capture":"Supported local UserPromptSubmit and Stop payload only; no transcript_path or tool output capture.",
                "not_full_history":True,"no_idle_model_calls":True},
            "bootstrap":{"packets_sha256":digest(bootstrap),"source_thread":thread["id"],"messages":len(messages),
                "source_time_basis":"Original turn-start timestamp; not delivery/completion time.",
                "status":"Historical integrated-thread Codex report only; no Gita or acc-posts-v1 conversation imported."},
            "preservation":["Before changes, verify exact current service identity and command using the approved native verifier.",
                "Verify four source identities/schema/receipt/backup/ACL bindings and all proposed code/config hashes; abort before mutation on mismatch.",
                "Hold the existing allowance lock across quiescence/stop. Abort for active sent/preparing tickets; never interrupt an active AI request.",
                "Prepare four versioned receipt copies/new controls without replacing old receipts or grants. Preserve old expired Git/business grants.",
                "Stop the verified service once under a held process handle; take a fresh verified native-later backup before additive DDL.",
                "Record stable logical hashes/counts of every existing native-later table and all existing SQL objects, plus other three DB byte hashes.",
                "Apply only listed additive history DDL in one transaction, preserving schema version9 and every pre-existing row/object.",
                "Import only the hash-bound historical Codex bootstrap through the existing receipt-bound publisher; validate in RAM before stopping the service.",
                "Copy the current allowance under its lock, retaining all ticket/spent/revocation data and original cap/expiry. Keep original ledger.",
                "Install the exact versioned self-hash-checked publisher and reviewed project hooks only if still absent; preserve config and use official trust review. No new Codex inference to test hooks.",
                "Start exactly once through the guarded launcher after receipt checks; compare logical/schema/ACL/source preservation and other DB bytes.",
                "Verify only local GET delivery/owner catalog/source availability; no test conversation or inference on founder's behalf."],
            "activation_hold":True,"gita":"Excluded: no Gita grant, import, bootstrap or runtime argument.",
            "notion":"After activation founder signs in once via official Notion OAuth. Verify expected workspace before search; read-only tool allowlist, no upgrades.",
            "limitations":["Code preparation and synthetic tests do not establish live OAuth/hook delivery.",
                "No Git capture, live journal ingestion, historical BUILD access, background polling, purchases or API-key fallback.",
                "Codex prompts/final replies are reported work, not every intermediate action or independently verified completion.",
                "Notion is retrieved on Send, bounded to three search results/pages and request-budget excerpts; no whole-workspace sync guarantee.",
                "Existing BUILD/POSTS/LEARN/PEOPLE capabilities and provider grants are preserved; this release does not silently enable their providers."]}
        plan["plan_sha256"]=digest(plan)
        review.mkdir(parents=True,exist_ok=False)
        values={"ownership-approved.json":manifest,"subscription-policy.json":subscription,"subscription-terms.json":policy.terms(),
            "codex-context-policy.json":codex,"notion-context-policy.json":notion,"project-bridge-policy.json":bridge,"hooks.json":hooks,"activation-plan.json":plan,
            "codex-bootstrap-packets.json":bootstrap,
            **{key+"-receipt.json":value for key,value in receipts.items()}}
        for name,value in values.items():
            with (review/name).open("x",encoding="utf8") as file:json.dump(value,file,indent=2);file.write("\n")
        with (review/"acc_live_context_hook.py").open("xb") as file:file.write(publisher)
        print(json.dumps({"review_dir":str(review),"plan_sha256":plan["plan_sha256"],"manifest_sha256":manifest_sha,
            "code_map_sha256":digest(pins),"files":len(values)+1,"activated":False}))


if __name__=="__main__":main()
