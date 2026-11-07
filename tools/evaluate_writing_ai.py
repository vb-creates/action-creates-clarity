"""Prepare a one-attempt real writing evaluation. Paid access defaults OFF.

Never launch with --allow-live-writing until the founder separately approves it.
"""
import argparse
import getpass
import hashlib
import http.client
import json
import os
import socket
import sys
import warnings
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def read_hidden_key():
    if not sys.stdin.isatty():
        raise RuntimeError("Live writing requires the founder's interactive terminal and separate approval. No credential read.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        value = getpass.getpass("Explicit writing evaluation API key (hidden, memory only): ")
    if not value.strip() or len(value) > 512 or any(c in value for c in "\r\n"):
        raise ValueError("A valid explicit evaluation credential is required.")
    return value.strip()


def approved_connection_factory():
    """Narrow direct-I/O capability created only after explicit live approval.

    Captured I/O reaches only api.openai.com:443; shared runtime keeps every
    other external socket/provider denied. No SDK/proxy/redirect/retry behavior.
    """
    raw_resolve, raw_connect = socket.getaddrinfo, socket.socket.connect
    def fixed_connect(address, timeout=60, source_address=None):
        if address != ("api.openai.com", 443) or source_address is not None:
            raise RuntimeError("Only the fixed OpenAI Responses destination is permitted.")
        entries = raw_resolve("api.openai.com", 443, type=socket.SOCK_STREAM)
        family, kind, protocol, _, endpoint = entries[0]
        channel = socket.socket(family, kind, protocol)
        try:
            channel.settimeout(timeout)
            raw_connect(channel, endpoint)
            return channel
        except Exception:
            channel.close()
            raise
    def factory():
        connection = http.client.HTTPSConnection("api.openai.com", 443, timeout=60)
        connection._create_connection = fixed_connect
        return connection
    return factory


def ledger_path(database):
    stat = database.stat()
    identity = os.path.normcase(str(database.resolve())) + ":" + str(stat.st_dev) + ":" + str(stat.st_ino)
    return ROOT / ".test-tmp" / ("posts-writing-evaluation-" + hashlib.sha256(identity.encode()).hexdigest()[:24]) / "attempts.sqlite3"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backup-manifest")
    parser.add_argument("--format", choices=("short", "long", "newsletter"), default="short")
    parser.add_argument("--model", default="gpt-6.1-sol")
    parser.add_argument("--describe", action="store_true", help="Print disabled policy only; no source database, ledger or credential access")
    parser.add_argument("--prepare-only", action="store_true", help="Default: real AI disabled; source review only")
    parser.add_argument("--allow-live-writing", action="store_true", help="Requires separate founder approval; hidden key input and exact browser consent")
    args = parser.parse_args(argv)
    if args.format == "newsletter" and args.allow_live_writing:
        parser.error("Newsletter paid activation and writing-quality evaluation are deferred. No credential access.")
    if args.allow_live_writing and (args.prepare_only or args.describe):
        parser.error("Live permission cannot be combined with preparation/description.")
    # Imports cannot load dotenv or inherit an enabled generic provider.
    exists = Path.exists
    with ExitStack() as bootstrap:
        bootstrap.enter_context(patch.dict(os.environ, {"ACC_AI_MODE": "offline", "OPENAI_API_KEY": "",
            "SOCIALDATA_API_KEY": "", "ACC_SOCIAL_PROVIDER": "disabled", "OPENAI_MODEL": "offline-only"}))
        bootstrap.enter_context(patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p)))
        from src.writing_evaluation import Policy, AttemptLedger, EvaluationGeneration
        policy = Policy(model=args.model)
        long_policies = {}
        if args.format == "long":
            from src.writing_long_evaluation import LongPolicy
            long_policies = {stage: LongPolicy(model=args.model, stage=stage, max_output_tokens=1200 if stage == "topics" else 4000)
                             for stage in ("topics", "draft")}
        if args.format == "newsletter":
            from src.newsletter_evaluation import NewsletterPolicy
            long_policies = {stage: NewsletterPolicy(model=args.model, stage=stage, max_output_tokens=1800 if stage == "topics" else 6000)
                             for stage in ("topics", "draft")}
        if args.describe:
            print(json.dumps({"paid_calls_enabled": False, "policy": ({stage: p.terms() for stage,p in long_policies.items()} if long_policies else policy.terms()),
                              "maximum_estimated_usd_before_taxes": sum(p.maximum_estimate() for p in long_policies.values()) if long_policies else policy.maximum_estimate()}, indent=2))
            return
        if args.allow_live_writing and not policy.is_current():
            raise RuntimeError("Review expired model/pricing policy before live activation; no credential read.")
        if not args.backup_manifest:
            parser.error("The existing verified handoff backup manifest is required.")
        from tools.serve_shared_writing import verified_evaluation, make_handler
        database = verified_evaluation(args.backup_manifest)
    # Fixed port prevents a second writing process beside the handed-off host.
    # Stop/replace only the known evaluation process after explicit approval.
    local = ThreadingHTTPServer(("127.0.0.1", 8012), BaseHTTPRequestHandler)
    key = None
    try:
        factory = approved_connection_factory() if args.allow_live_writing else None
        if args.allow_live_writing:
            key = read_hidden_key()
        path = ledger_path(database)
        from tools.shared_writing_runtime import offline_runtime
        stage_paths = {stage: path.parent / (("newsletter-" if args.format == "newsletter" else "long-") + stage + "-attempts.sqlite3") for stage in long_policies}
        runtime_args = {"evaluation_ledgers": tuple(stage_paths.values())} if long_policies else {"evaluation_ledger": path}
        with offline_runtime(database, **runtime_args):
            from src.shared_writing import SharedWritingDatabase
            db = SharedWritingDatabase(database)
            long_posts = None
            newsletter = None
            if args.format == "newsletter":
                from src.newsletter import Newsletter
                from src.newsletter_evaluation import NewsletterEvaluation
                from src.writing_long import LongPosts
                from src.writing_generation import WritingGeneration
                ledgers = {stage: AttemptLedger(stage_paths[stage], p) for stage,p in long_policies.items()}
                newsletter = Newsletter(db, evaluation=NewsletterEvaluation(db, ledgers, armed=False))
                generation = WritingGeneration(db)
                long_posts = LongPosts(db)
            elif long_policies:
                from src.writing_long import LongPosts
                from src.writing_long_evaluation import LongEvaluation
                from src.writing_generation import WritingGeneration
                ledgers = {stage: AttemptLedger(stage_paths[stage], p) for stage,p in long_policies.items()}
                long_posts = LongPosts(db, evaluation=LongEvaluation(db, ledgers, armed=args.allow_live_writing,
                    credentials=(lambda: key) if args.allow_live_writing else None, connection_factory=factory))
                generation = WritingGeneration(db)  # Short Posts stay disabled in a Long Post evaluation.
            else:
                ledger = AttemptLedger(path, policy)
                generation = EvaluationGeneration(db, ledger, policy=policy, armed=args.allow_live_writing,
                    credentials=(lambda: key) if args.allow_live_writing else None, connection_factory=factory)
            notice = ("Approved writing evaluation ONLY: one explicitly reviewed request to OpenAI; no retries. "
                      "Conversation replies and ingestion remain disabled." if args.allow_live_writing else
                      "Real writing evaluation is DISABLED. Source review and saved drafts work; no credentials or external calls.")
            if long_policies:
                notice = ("Long Post evaluation: separate topic and draft consent, one attempt each, no automatic retries. "
                          "Short Posts, conversation replies and ingestion are disabled." if args.allow_live_writing else
                          "Real Long Post evaluation is DISABLED. No credentials, provider calls or substituted excerpts.")
            if args.format == "newsletter":
                notice = "Paid Newsletter calls are DISABLED. Writing-quality evaluation is deferred. No credentials, external transmission or automatic generation."
            local.RequestHandlerClass = make_handler(db, generation=generation, long_posts=long_posts, newsletter=newsletter, evaluation_notice=notice)
            print("WRITING EVALUATION: http://127.0.0.1:8012/#posts", flush=True)
            print(notice, flush=True)
            local.serve_forever()
    finally:
        key = None
        local.server_close()


if __name__ == "__main__":
    main()
