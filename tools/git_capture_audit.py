"""Audit guard for an explicitly approved ephemeral read-only Git capture.

Importing this module installs nothing and opens no files. The exception is only
CPython's os.open(os.devnull, os.O_RDWR) subprocess redirection on Windows.
"""
import os
from pathlib import Path


def _subprocess_windows_null(path, mode, flags):
    optional = getattr(os, "O_NOINHERIT", 0) | getattr(os, "O_BINARY", 0)
    return (os.name == "nt" and os.devnull.casefold() == "nul" and mode is None
            and os.fsdecode(path).casefold() == "nul" and type(flags) is int
            and flags & ~optional == os.O_RDWR)


def read_only_capture_audit(event, args):
    if event.startswith("socket.") or event == "sqlite3.connect":
        raise RuntimeError("Network and database access are forbidden in this operation.")
    if event != "open" or not isinstance(args[0], (str, bytes, os.PathLike)):
        return
    raw, mode, flags = args[0], args[1], args[2]
    path = Path(os.fsdecode(raw))
    writes = any(c in str(mode or "") for c in ("w", "a", "x", "+")) or (flags or 0) & (
        os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)
    if writes:
        # No basename matching, path normalization, arbitrary devices, high-level
        # write modes, creation/truncation/append flags, or unknown flags qualify.
        if _subprocess_windows_null(raw, mode, flags):
            return
        raise RuntimeError("Read-only operation: file writes are forbidden.")
    if (path.name.casefold() == ".env" or path.name.casefold().startswith(".env.")
            or path.name.casefold() in {"auth.json", "credentials.json"}
            or path.suffix.casefold() in {".key", ".jsonl", ".sqlite", ".sqlite3", ".db"}):
        raise RuntimeError("Credential, journal and database files are forbidden.")
