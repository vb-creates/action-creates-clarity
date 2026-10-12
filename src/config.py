import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_env():
    """Read simple KEY=value lines without overriding shell variables."""
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


load_env()
DB_PATH = Path(os.getenv("ACC_DB_PATH", str(ROOT / "data" / "clarity.sqlite3")))
PORT = int(os.getenv("PORT", "8000"))
MODEL = os.getenv("OPENAI_MODEL", "gpt-5.6-terra")


def ai_enabled():
    return bool(os.getenv("OPENAI_API_KEY", "").strip()) and os.getenv("ACC_AI_MODE", "auto") != "offline"


def social_provider_name():
    """Return the deliberately explicit social-discovery provider selection."""
    return os.getenv("ACC_SOCIAL_PROVIDER", "disabled").strip().lower() or "disabled"


def social_seed_handle():
    return os.getenv("ACC_SOCIAL_SEED_HANDLE", "@VaibhavCreates").strip()


def socialdata_api_key():
    """Return the local-only credential for the SocialData adapter."""
    return os.getenv("SOCIALDATA_API_KEY", "").strip()


def social_anchor_handles():
    """Return configured X handles in order, without choosing accounts on the user's behalf."""
    handles = []
    seen = set()
    for value in os.getenv("ACC_SOCIAL_ANCHORS", "").split(","):
        handle = value.strip().lstrip("@")
        key = handle.casefold()
        if handle and key not in seen:
            handles.append("@" + handle)
            seen.add(key)
    return handles


def _bounded_social_setting(name, default, minimum, maximum):
    raw = os.getenv(name, str(default)).strip()
    try:
        return max(minimum, min(maximum, int(raw)))
    except ValueError:
        return default


def social_anchor_limit():
    return _bounded_social_setting("ACC_SOCIAL_ANCHOR_LIMIT", 2, 1, 20)


def social_anchor_post_limit():
    # People V1 checks a small chronological window: the newest usable Dan
    # post first, then the next one only when the first has no useful replies.
    return _bounded_social_setting("ACC_SOCIAL_ANCHOR_POST_LIMIT", 3, 1, 3)


def social_anchor_comment_limit():
    return _bounded_social_setting("ACC_SOCIAL_ANCHOR_COMMENT_LIMIT", 6, 1, 20)


def social_candidate_limit():
    return _bounded_social_setting("ACC_SOCIAL_CANDIDATE_LIMIT", 6, 1, 15)
