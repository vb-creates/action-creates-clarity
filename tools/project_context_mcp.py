"""Explicit, owner-bound ACC MCP over stdio. No providers, startup migration or defaults.

Can be launched by Codex MCP or a separately approved private Secure MCP Tunnel.
The source is bound by the launch plan, never by a model-supplied project/owner.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).absolute().parent.parent
sys.path.insert(0, str(ROOT))
MAX_FRAME = 65536


def parse_frame(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate request field.")
            result[key] = value
        return result
    return json.loads(raw.decode("utf8"), object_pairs_hook=unique,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("Invalid JSON number.")))


def serve(bridge, source_id, incoming, outgoing):
    initialized = False
    ready = False
    while True:
        raw = incoming.readline(MAX_FRAME + 1)
        if not raw:
            return
        if len(raw) > MAX_FRAME or not raw.endswith(b"\n"):
            response = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Bounded newline-delimited JSON required"}}
            outgoing.write((json.dumps(response) + "\n").encode("utf8")); outgoing.flush()
            return
        if not raw.strip():
            continue
        try:
            request = parse_frame(raw)
            bridge.policy.check()
            method = request.get("method") if isinstance(request, dict) else None
            if method == "notifications/initialized" and initialized:
                ready = True
            if not ready and method not in {"initialize", "notifications/initialized", "ping"}:
                response = {"jsonrpc": "2.0", "id": request.get("id") if isinstance(request, dict) else None,
                            "error": {"code": -32002, "message": "Initialize this MCP connection before calling tools"}}
            else:
                response = bridge.rpc(source_id, request)
                if method == "initialize" and response and "result" in response:
                    initialized, ready = True, False
        except (ValueError, UnicodeError):
            response = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Invalid JSON request"}}
        except Exception:
            # Never print SQL messages, source bodies, credentials or private paths.
            response = {"jsonrpc": "2.0", "id": None, "error": {"code": -32001, "message": "Connector permission or storage is unavailable"}}
            outgoing.write((json.dumps(response) + "\n").encode("utf8")); outgoing.flush()
            return
        if response is not None:
            outgoing.write((json.dumps(response, ensure_ascii=False) + "\n").encode("utf8")); outgoing.flush()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--approve-manifest", required=True)
    parser.add_argument("--bridge-policy", required=True)
    parser.add_argument("--approve-bridge-policy", required=True)
    parser.add_argument("--source", required=True)
    args = parser.parse_args(argv)
    try:
        from src.owner_config import load_json, validate_manifest, digest
        from src.project_bridge import BridgePolicy, ProjectBridge
        manifest = validate_manifest(load_json(args.manifest))
        if digest(manifest) != args.approve_manifest:
            raise PermissionError("Approve the exact existing ownership manifest.")
        policy = BridgePolicy(load_json(args.bridge_policy), args.approve_bridge_policy, digest(manifest),
                              reader=lambda: load_json(args.bridge_policy))
        if args.source not in policy.sources:
            raise PermissionError("Bind one explicit connector identity.")
        spec = next(s for s in manifest["owners"] if s["id"] == policy.value["owner"])
        if spec["role"] != "native":
            raise PermissionError("Business proposals belong to the explicitly approved native owner.")
        receipts = [load_json(s["receipt"]) for s in manifest["owners"]]
        from tools.private_owners_runtime import offline_runtime
        with offline_runtime([s["source"] for s in manifest["owners"]], backups=[r["backup"] for r in receipts]):
            from src.owner_database import ApprovedOwnerDatabase
            from src.storage_owners import StorageOwner
            owner = StorageOwner(spec["id"], spec["label"], spec["role"], ApprovedOwnerDatabase(spec))
            bridge = ProjectBridge(owner, policy)
            serve(bridge, args.source, sys.stdin.buffer, sys.stdout.buffer)
        return 0
    except Exception as exc:
        print("ACC connector could not start: " + type(exc).__name__, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
