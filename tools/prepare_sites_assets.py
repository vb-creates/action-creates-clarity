"""Export only ACC's code-owned browser assets, never databases or runtime files."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "sites" / "acc-web"


def prepare():
    from tools.serve_shared_writing import ASSETS
    names = {"index.html", "development-handoffs.js"} | {p.lstrip("/") for p in ASSETS if p != "/"}
    assets = {}
    hashes = {}
    for name in sorted(names):
        path = ROOT / "src" / "static" / name
        if path.is_symlink() or path.resolve().parent != (ROOT / "src" / "static").resolve():
            raise ValueError("Only original static code files may be exported.")
        raw = path.read_bytes()
        hashes[name] = hashlib.sha256(raw).hexdigest()
        text = raw.decode("utf8")
        if name == "index.html":
            text = text.replace('<script defer src="/app.js">', '<script defer src="/hosting-status.js"></script>\n  <script defer src="/app.js">')
        if name == "app.js":
            # Only the exported web copy changes. Existing local code/approval hashes stay intact.
            for original, hosted in [
                ("Your local server isn't responding.", "Hosted workspace unavailable"),
                ("Use your approved private startup command, then refresh this page.",
                 "No local records have been copied into this preview.")
            ]:
                if text.count(original) != 1:
                    raise ValueError("ACC startup notice changed; review the hosted adaptation.")
                text = text.replace(original, hosted)
        mime = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}[path.suffix]
        assets["/" + name] = {"text": text, "type": mime + "; charset=utf-8"}
    assets["/hosting-status.js"] = {"type": "text/javascript; charset=utf-8", "text": """'use strict';
fetch('/api/hosting-status').then(r=>r.ok?r.json():null).then(status=>{
  const label=document.querySelector('.local-pill');
  if(label){label.textContent='Private web preview';label.title=status?.notice||'Sign in to ACC';}
  const dot=document.querySelector('.online-dot');if(dot)dot.title='Private web preview';
}).catch(()=>{});
"""}
    SITE.mkdir(parents=True, exist_ok=True)
    (SITE / "assets.json").write_text(json.dumps(assets, ensure_ascii=False), encoding="utf8")
    (SITE / "asset-provenance.json").write_text(json.dumps({"source": "src/static", "sha256": hashes}, indent=2) + "\n", encoding="utf8")
    print(f"Exported {len(names)} original ACC assets; no runtime data read.")


if __name__ == "__main__":
    prepare()
