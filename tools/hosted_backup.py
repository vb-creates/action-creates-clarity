"""Local consistent backups of an approved hosted bundle, never external upload.

Writes to a NEW directory only. Restore verification never replaces live owners.
"""
import argparse
import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path


def create_backup(manifest_path, bundle_path, approval, output):
    from tools.hosted_storage import verify_bundle
    from tools.hosted_owners import open_hosted_registry
    manifest, bundle = verify_bundle(manifest_path, bundle_path, approval)
    folder = Path(output).absolute()
    if folder.resolve() != folder or folder.exists():
        raise ValueError("Backup destination must be a new non-redirected directory.")
    protected = [Path(s["source"]).resolve() for s in manifest["owners"]]
    if any(folder == p or folder.is_relative_to(p.parent) for p in protected):
        raise ValueError("Backup output must be separate from owner storage.")
    registry = open_hosted_registry(manifest, bundle["snapshots"])
    folder.mkdir(parents=True)
    try:
        report = {"version": 1, "bundle_sha256": approval, "owners": {}}
        for owner in registry.owners.values():
            target = folder / (owner.id + ".sqlite3")
            with owner.db.connect(readonly=True) as source, closing(sqlite3.connect(target)) as dest:
                source.backup(dest)
                if [r[0] for r in dest.execute("PRAGMA integrity_check")] != ["ok"] or dest.execute("PRAGMA foreign_key_check").fetchone():
                    raise RuntimeError("Backup integrity verification failed.")
            report["owners"][owner.id] = {"file": target.name, "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}
        (folder / "backup.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
        return report
    finally:
        for owner in registry.owners.values():
            pin = getattr(owner.db, "_readonly_pin", None)
            if pin:
                pin.close()


def verify_backup(folder):
    from src.owner_config import load_json
    folder = Path(folder).absolute()
    report = load_json(folder / "backup.json")
    if report.get("version") != 1 or len(report.get("owners", {})) != 4:
        raise ValueError("A complete four-owner backup report is required.")
    for owner, item in report["owners"].items():
        name = item["file"]
        if Path(name).name != name or not name.endswith(".sqlite3"):
            raise ValueError("Invalid backup member.")
        path = folder / name
        if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
            raise RuntimeError("Backup content changed.")
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as con:
            if [r[0] for r in con.execute("PRAGMA integrity_check")] != ["ok"] or con.execute("PRAGMA foreign_key_check").fetchone():
                raise RuntimeError("Backup integrity check failed.")
    return {"status": "verified", "owners": len(report["owners"]), "live_records_changed": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    backup = sub.add_parser("create")
    backup.add_argument("--manifest", required=True)
    backup.add_argument("--bundle", required=True)
    backup.add_argument("--approve-bundle", required=True)
    backup.add_argument("--output", required=True)
    verify = sub.add_parser("verify")
    verify.add_argument("--directory", required=True)
    args = parser.parse_args()
    result = verify_backup(args.directory) if args.command == "verify" else create_backup(
        args.manifest, args.bundle, args.approve_bundle, args.output)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    from tools.hosted_runtime import bootstrap
    with bootstrap():
        main()
