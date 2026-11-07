"""Plan/initialize NEW EMPTY hosted storage, or verify a prepared bundle.

No migration, import, rebind or receipt-refresh operation is provided.
"""
import argparse
import hashlib
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOSTED_FILES = (
    "tools/hosted_owners.py", "tools/hosted_storage.py", "tools/hosted_runtime.py",
    "tools/serve_sites_backend.py", "tools/sites_backend_boundary.py",
    "tools/hosted_healthcheck.py", "tools/hosted_backup.py", "sites/acc-web/route-policy.json",
)
OWNERS = (
    ("hosted-history", "history", []),
    ("hosted-native", "native", ["native_write", "writing_write", "reading_write", "project_context_write"]),
    ("hosted-native-two", "native", ["native_write", "writing_write", "reading_write", "project_context_write"]),
    ("hosted-writing", "writing", ["writing_write"]),
)


def hosted_code_hashes():
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in HOSTED_FILES}


def plan(root):
    from src.owner_config import digest
    root = Path(root).absolute()
    if any(p.is_symlink() or p.resolve() != p.absolute() for p in (root, *root.parents)):
        raise ValueError("Hosted storage must use explicit non-redirected paths.")
    body = {"version": 1, "operation": "initialize-empty-hosted-owners", "root": str(root),
            "owners": [{"id": key, "role": role, "permissions": permissions} for key, role, permissions in OWNERS],
            "application_code": __import__("src.private_storage", fromlist=["code_hashes"]).code_hashes(),
            "hosted_code": hosted_code_hashes(), "records_to_import": 0}
    return {**body, "plan_sha256": digest(body)}


def initialize(root, approval):
    from src.owner_config import digest
    value = plan(root)
    if approval != value["plan_sha256"]:
        raise PermissionError("Approve this exact empty-storage plan.")
    root = Path(value["root"])
    # Never adopt a volume containing records, receipts or a failed prior init.
    if root.exists() and any(root.iterdir()):
        raise RuntimeError("Hosted root is not empty; no repair, migration or overwrite was attempted.")
    root.mkdir(parents=True, exist_ok=True)
    from src.db import Database
    from src.native_brain_dump import install_native_schema
    from src.project_contributions import install_schema
    from src.owner_database import identity, schema_digest
    from src.private_storage import code_hashes
    for folder in ("owners", "history", "backups", "metadata"):
        (root / folder).mkdir()
    (root / "metadata/initialization-plan.json").write_text(json.dumps(value, indent=2) + "\n", encoding="utf8")
    manifest = {"version": 1, "primary_owner": "hosted-history", "owners": []}
    snapshots = {}
    for name, role, permissions in OWNERS:
        source = root / ("history" if not permissions else "owners") / (name + ".sqlite3")
        db = Database(source)
        if role == "native":
            with db.connect() as con:
                install_native_schema(con)
                install_schema(con)
        # Quiesce the brand-new source before approval. No existing file can
        # reach this branch, and no records are seeded or imported.
        with db.connect() as con:
            con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            schema = schema_digest(con)
        backup = root / "backups" / (name + "-initial.sqlite3")
        with closing(sqlite3.connect(source)) as con, closing(sqlite3.connect(backup)) as dest:
            con.backup(dest)
        receipt = {"version": 1, "state": "approved-owner-access", "owner": name, "role": role,
            "source": str(source), "source_identity": identity(source), "backup": str(backup),
            "backup_sha256": hashlib.sha256(backup.read_bytes()).hexdigest(), "schema_sha256": schema,
            "code_hashes": code_hashes(), "permissions": permissions}
        receipt["receipt_sha256"] = digest(receipt)
        receipt_path = root / "metadata" / (name + "-access.json")
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf8")
        manifest["owners"].append({"id": name, "label": name.replace("hosted-", "Hosted "), "role": role,
            "source": str(source), "receipt": str(receipt_path), "receipt_sha256": receipt["receipt_sha256"]})
        if not permissions:
            snapshots[name] = hashlib.sha256(source.read_bytes()).hexdigest()
    (root / "metadata/owners.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")
    bundle = {"version": 1, "manifest_sha256": digest(manifest), "snapshots": snapshots,
              "hosted_code": hosted_code_hashes(), "initialization_plan_sha256": value["plan_sha256"]}
    (root / "metadata/bundle.json").write_text(json.dumps(bundle, indent=2) + "\n", encoding="utf8")
    return {"root": str(root), "records_imported": 0, "manifest_sha256": digest(manifest),
            "bundle_sha256": digest(bundle)}


def verify_bundle(manifest_path, bundle_path, approval):
    from src.owner_config import load_json, digest, validate_manifest
    manifest = validate_manifest(load_json(manifest_path))
    bundle = load_json(bundle_path)
    if (set(bundle) != {"version", "manifest_sha256", "snapshots", "hosted_code", "initialization_plan_sha256"}
            or bundle["version"] != 1 or digest(bundle) != approval
            or bundle["manifest_sha256"] != digest(manifest) or bundle["hosted_code"] != hosted_code_hashes()
            or not isinstance(bundle["snapshots"], dict)):
        raise PermissionError("Hosted bundle, approval, code or owner binding changed.")
    return manifest, bundle


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for command in ("plan", "initialize"):
        item = sub.add_parser(command)
        item.add_argument("--root", required=True)
        if command == "initialize":
            item.add_argument("--approve-plan", required=True)
    args = parser.parse_args(argv)
    result = plan(args.root) if args.command == "plan" else initialize(args.root, args.approve_plan)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    from tools.hosted_runtime import bootstrap
    with bootstrap():
        main()
