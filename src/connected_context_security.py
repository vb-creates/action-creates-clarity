"""Shared deny rules for local Connected Context metadata, never file contents."""

import re
import unicodedata
from urllib.parse import unquote


_PRIVATE_DIRECTORIES = {
    "secrets", "secret", "credentials", "credential", "private", "data",
    ".ssh", ".aws", ".gnupg", ".git", ".test-tmp",
}
_PRIVATE_FILES = {"auth.json", ".netrc", "_netrc", ".npmrc", ".pypirc"}
_PRIVATE_EXTENSIONS = (
    ".pem", ".key", ".p12", ".pfx", ".mdb", ".accdb", ".db", ".db3", ".dbf",
    ".sqlite", ".sqlite3", ".s3db", ".duckdb", ".realm",
)
_SSH_PRIVATE_KEY = re.compile(r"id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:$|[.-](?!pub$))")
_CREDENTIAL_FILE = re.compile(r"(?:credentials?|secrets?)\.(?:json|jsonl|ya?ml|ini|toml|txt|xml|csv)$")
_BACKUP_SUFFIX = re.compile(r"(?:\.(?:bak|backup|old|orig|tmp|swp)(?:[.-][a-z0-9_-]+)?|~)$")
_CODEX_PUBLIC_NAMES = {"config.toml", "agents.md", "skills", "hooks"}
_PATH_TOKEN = re.compile(r"[^\s\"'`<>()[\]{},;!?=]+")
_SECRET_LITERAL = re.compile(
    r"(?:\bsk-[A-Za-z0-9_-]{20,}\b|\bgh[pousr]_[A-Za-z0-9_]{20,}\b|"
    r"\bgithub_pat_[A-Za-z0-9_]{20,}\b|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|"
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/-]{12,})",
    re.IGNORECASE,
)
_SECRET_ASSIGNMENT = re.compile(
    r"\b(?:[A-Za-z][A-Za-z0-9_]*_)?(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|"
    r"auth[_ -]?token|bearer[_ -]?token|token|password|private[_ -]?key|authorization|credentials?)"
    r"\s*[:=]\s*\S+",
    re.IGNORECASE,
)


def _normalized(value):
    # Only the matching view changes; original safe metadata remains untouched.
    value = unicodedata.normalize("NFKC", value)
    for _ in range(2):
        value = unquote(value)
    value = "".join('"' if unicodedata.category(char) in {"Pi", "Pf"} else char
                    for char in value if unicodedata.category(char) != "Cf")
    return value.replace("\\", "/").casefold()


def is_sensitive_path(path):
    """Recognize private path components on Windows/POSIX, including encoded forms.

    Credentials source modules (e.g. src/auth.py and src/credentials.py), public
    SSH keys, and Codex project configuration remain ordinary source metadata.
    """
    if not isinstance(path, str) or "\x00" in path:
        return True
    normalized = _normalized(path).strip(" \t\r\n\"'`")
    # Check both filename and stream/prefix portions: C:auth.json, file:.env,
    # and .env:metadata must not hide behind drive or URI/ADS syntax.
    parts = [part.rstrip(" .") for component in normalized.split("/") for part in component.split(":")
             if part not in {"", ".", ".."}]
    for index, part in enumerate(parts):
        name = part
        for _ in range(3):
            name = _BACKUP_SUFFIX.sub("", name)
        if name in _PRIVATE_DIRECTORIES or name in _PRIVATE_FILES:
            return True
        if name == ".env" or name.startswith(".env."):
            return True
        if _CREDENTIAL_FILE.fullmatch(name) or _SSH_PRIVATE_KEY.match(name):
            return True
        if any(name.endswith(extension) or re.search(re.escape(extension) + r"[-.](?:wal|shm|journal|bak|backup|tmp)(?:$|[.-])", name)
               for extension in _PRIVATE_EXTENSIONS):
            return True
        if name == ".codex" and (index + 1 == len(parts) or parts[index + 1] not in _CODEX_PUBLIC_NAMES):
            return True
        if name == ".docker" and index + 1 < len(parts) and parts[index + 1] == "config.json":
            return True
        if name == "data-samples" and index + 1 < len(parts) and parts[index + 1] == "september-4.json":
            return True
    return False


def validate_connected_text(text, *, path_value=False):
    """Reject unsafe path references/secrets without putting the offending value in errors."""
    if not isinstance(text, str):
        raise ValueError("Connected metadata text must be a string.")
    matching_text = _normalized(text)
    if _SECRET_LITERAL.search(matching_text) or _SECRET_ASSIGNMENT.search(matching_text):
        raise ValueError("Connected source evidence cannot contain credentials or secrets.")
    if "\x00" in text or (path_value and is_sensitive_path(text)):
        raise ValueError("Connected source evidence cannot reference protected local files.")
    for token in _PATH_TOKEN.findall(matching_text):
        # Plain prose words are not path references. Explicit paths, filenames,
        # dotfiles and references embedded inside sentences are checked alike.
        token = token.rstrip(".:")
        if ("/" in token or "." in token or token.startswith("id_")) and is_sensitive_path(token):
            raise ValueError("Connected source evidence cannot reference protected local files.")


def validate_transcript_text(text):
    """Explicitly authorized transcript words, never a file-read instruction.

    Historical discussion may mention private paths without granting access to
    those files. Credential literals/assignments are still withheld from AI.
    Existing metadata-path rules remain unchanged for all other source kinds.
    """
    if not isinstance(text, str) or "\x00" in text:
        raise ValueError("Transcript text is invalid.")
    matching = _normalized(text)
    if _SECRET_LITERAL.search(matching) or _SECRET_ASSIGNMENT.search(matching):
        raise ValueError("Transcript text containing potential credentials must be withheld.")


def is_path_field(key):
    """Recognize supported path-bearing metadata keys, including camelCase/plurals."""
    key = unicodedata.normalize("NFKC", key)
    key = "".join(char for char in key if unicodedata.category(char) != "Cf")
    normalized = _normalized(re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", key)).replace("-", "_")
    return normalized in {"file", "files", "filename", "filenames", "directory", "directories", "dir", "dirs", "location", "locations"} or any(
        normalized == part or normalized.endswith("_" + part)
        for part in ("path", "paths", "file", "files", "filename", "filenames", "directory", "directories")
    )


def normalized_metadata_key(key):
    """Use the same presentation/encoding view for credential-key deny rules."""
    return _normalized(key)
