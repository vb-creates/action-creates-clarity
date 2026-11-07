"""Gita-only source publisher over bounded stdio. Never reads ChatGPT internals.

The calling Codex session uses its supported chat-history tools, then delivers
their text-only packets here. No AI/model/API/network request occurs in this tool.
"""
import argparse
import json
import sys
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).absolute().parent.parent
sys.path.insert(0, str(ROOT))
MAX_FRAME = 1_048_576


def dispatch(history, packet):
    if not isinstance(packet, dict) or set(packet) != {"operation", "data"}:
        raise ValueError("Use an exact history publisher packet.")
    operation, data = packet["operation"], packet["data"]
    if operation == "inventory":
        return history.inventory(data)
    if operation == "page":
        return history.import_page(data)
    if operation == "status" and data == {}:
        return history.status()
    if operation == "sync_status" and isinstance(data, dict) and set(data) == {"status", "detail"}:
        history.sync_event(data["status"], data["detail"])
        return {"recorded": True}
    raise PermissionError("This publisher cannot approve decisions, read other stores or call a provider.")


def serve(history, incoming, outgoing):
    from tools.project_context_mcp import parse_frame
    while True:
        line = incoming.readline(MAX_FRAME + 1)
        if not line:
            return
        try:
            if len(line) > MAX_FRAME or not line.endswith(b"\n"):
                raise ValueError("Frame exceeds its bound.")
            result = dispatch(history, parse_frame(line))
            response = {"ok": True, "result": result}
        except Exception as error:
            response = {"ok": False, "error_kind": type(error).__name__,
                        "error": "History scope, source data or storage check failed. No automatic retry."}
        outgoing.write((json.dumps(response, ensure_ascii=False) + "\n").encode("utf8"))
        outgoing.flush()
        if not response["ok"]:
            return


@contextmanager
def open_history(manifest_path, approved_manifest, policy_path, approved_policy):
    from src.owner_config import load_json, validate_manifest, digest
    from src.project_history import HistoryPolicy, ProjectHistory
    manifest = validate_manifest(load_json(manifest_path))
    if digest(manifest) != approved_manifest:
        raise PermissionError("Manifest approval differs.")
    policy = HistoryPolicy(load_json(policy_path), approved_policy, digest(manifest), reader=lambda: load_json(policy_path))
    spec = next(s for s in manifest["owners"] if s["id"] == policy.value["owner"])
    receipts = [load_json(s["receipt"]) for s in manifest["owners"]]
    from tools.private_owners_runtime import offline_runtime
    with offline_runtime([s["source"] for s in manifest["owners"]], backups=[r["backup"] for r in receipts]):
        from src.owner_database import ApprovedOwnerDatabase
        from src.storage_owners import StorageOwner
        owner = StorageOwner(spec["id"], spec["label"], spec["role"], ApprovedOwnerDatabase(spec))
        yield ProjectHistory(owner, policy)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--approve-manifest", required=True)
    parser.add_argument("--history-policy", required=True)
    parser.add_argument("--approve-history", required=True)
    args = parser.parse_args(argv)
    try:
        with open_history(args.manifest,args.approve_manifest,args.history_policy,args.approve_history) as history:
            serve(history, sys.stdin.buffer, sys.stdout.buffer)
        return 0
    except Exception as error:
        print("History publisher unavailable: " + type(error).__name__, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
