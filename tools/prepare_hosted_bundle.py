"""Export an allowlisted backend source/build context. Never reads runtime data."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def prepare(output):
    output = Path(output).absolute()
    if output.resolve() != output or output.exists():
        raise ValueError("Choose a new non-redirected output directory.")
    # Select code by extension from known code roots, never copy a worktree.
    selected = {}
    for directory in ("src", "tools"):
        for path in (ROOT / directory).rglob("*"):
            if path.is_file() and path.suffix in ({".py", ".js", ".css", ".html", ".svg"} if directory == "src" else {".py"}):
                if path.is_symlink() or path.resolve() != path.absolute():
                    raise ValueError("Source redirects are not allowed in the backend build context.")
                selected[path.relative_to(ROOT).as_posix()] = path
    selected["sites/acc-web/route-policy.json"] = ROOT / "sites/acc-web/route-policy.json"
    # Include only the new synthetic release checks, not historical fixtures.
    for name in ("tests/test_hosted_backend.py", "tests/test_hosted_packaging.py", "tests/sites_gateway_client.mjs",
                 "sites/acc-web/worker/gateway.mjs", "sites/acc-web/scripts/test-hosted-binding.mjs"):
        selected[name] = ROOT / name
    for name in ("Dockerfile", "compose.json", "Caddyfile", ".env.example", "README.md"):
        selected[name] = ROOT / "deploy/acc-backend" / name
        selected["deploy/acc-backend/" + name] = ROOT / "deploy/acc-backend" / name
    output.mkdir(parents=True)
    hashes = {}
    for relative, source in sorted(selected.items()):
        target = output / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        content = source.read_bytes()
        target.write_bytes(content)
        hashes[relative] = hashlib.sha256(content).hexdigest()
    (output / "SOURCE-MANIFEST.json").write_text(json.dumps({"version": 1, "files": hashes}, indent=2) + "\n", encoding="utf8")
    print(f"Prepared {len(hashes)} code/configuration files. No databases, dotenv, receipts, journals or credentials exported.")
    return hashes


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True)
    prepare(parser.parse_args().output)
