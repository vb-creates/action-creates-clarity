"""Explicit BUILD Codex consent; bounded ingestion stays out of AI context."""

import threading

from .codex_activity_adapter import CodexDiscoveryError, DISCOVERY_FAILURES, LocalCodexMetadataAdapter, validate_connection_paths
from .codex_activity_ingestion import SCOPES, metadata_permission


_LOCKS = {}
_LOCKS_GUARD = threading.Lock()


def project_codex_connection(db, project_id):
    connection = db.get_project_codex_connection(project_id)
    if not connection:
        return {"authorized": False, "status": "not_connected", "notice": "No Codex source is authorized for this project."}
    authorized = (connection["source_status"] == "active" and connection["source_kind"] == "codex"
                  and metadata_permission(connection["permissions"]))
    status = connection["discovery_status"] if authorized else "revoked"
    notices = {
        "revoked": "Codex access is revoked. New explicit consent is required to restore it.",
        "never": "Authorized; structural discovery has not run under this authorization.",
        "ready": "Structural discovery checked candidate activity files. Their contents and task outcomes have not been read or verified.",
        "failed": "Codex structural discovery could not complete. Previous checks do not verify current activity.",
    }
    return {
        "authorized": authorized, "status": status, "source_root": connection["source_root"],
        "repository_path": connection["repository_path"], "authorization_revision": connection["authorization_revision"],
        "last_attempt_at": connection["last_attempt_at"], "last_success_at": connection["last_success_at"],
        "summary": connection["discovery_summary"] if authorized else None,
        "error_kind": connection["discovery_error_kind"] if authorized else None, "notice": notices[status],
        "ingestion_authorized": authorized and connection["permissions"] == {"read_only": True, "scopes": SCOPES},
        "ingestion": connection["ingestion"] if authorized else None,
    }


def authorize_project_codex_activity(db, project_id, authorized):
    # Existing metadata consent cannot silently expand to transcript access.
    revision = db.get_project_codex_authorization_revision(project_id)
    connection = db.get_project_codex_connection(project_id)
    if authorized is not True or not connection or not project_codex_connection(db, project_id)["authorized"]:
        raise ValueError("An active Codex connection and explicit activity consent are required.")
    try:
        db.grant_project_codex_authorization(project_id, connection["source_root"], connection["repository_path"],
                                            revision, authorized=True, ingestion=True)
    except PermissionError:
        raise BlockingIOError("Codex access changed. Review activity consent again.") from None
    return {"codex_connection": project_codex_connection(db, project_id)}


def authorize_project_codex(db, project_id, source_root, repository_path, authorized):
    # Pin before any slow validation. Disconnect increments even if no row exists.
    revision = db.get_project_codex_authorization_revision(project_id)
    if authorized is not True:
        raise ValueError("Explicit read-only Codex metadata authorization is required.")
    source_root, repository_path = validate_connection_paths(source_root, repository_path)
    try:
        db.grant_project_codex_authorization(project_id, source_root, repository_path, revision, authorized=True)
    except PermissionError:
        raise BlockingIOError("Codex authorization changed. Review access and authorize again only if you choose.") from None
    # Authorization does NOT open Codex's metadata index or journals.
    return {"codex_connection": project_codex_connection(db, project_id)}


def revoke_project_codex(db, project_id):
    db.revoke_project_codex_authorization(project_id)
    return {"codex_connection": project_codex_connection(db, project_id)}


def discover_project_codex(db, project_id, *, adapter=None):
    connection = db.get_project_codex_connection(project_id)
    if not connection or not project_codex_connection(db, project_id)["authorized"]:
        raise ValueError("Authorize a Codex source for this project before discovery.")
    source_id, revision = connection["source_id"], connection["authorization_revision"]
    key = (str(db.path.absolute()), project_id, revision)
    with _LOCKS_GUARD:
        mutex = _LOCKS.setdefault(key, threading.Lock())
    if not mutex.acquire(blocking=False):
        raise BlockingIOError("This project's Codex discovery is already running.")
    try:
        attempt = db.begin_project_codex_discovery(project_id, source_id, revision)
        try:
            summary = (adapter or LocalCodexMetadataAdapter()).discover(
                connection["source_root"], connection["repository_path"],
                lambda: db.check_codex_authorization(project_id, source_id, revision),
            )
            db.finish_project_codex_discovery(project_id, source_id, revision, attempt, summary=summary)
        except PermissionError:
            raise
        except Exception as error:
            kind = error.category if isinstance(error, CodexDiscoveryError) and error.category in DISCOVERY_FAILURES else "discovery_failed"
            # Categories and exception type only, never exception messages/paths.
            print(f"BUILD Codex discovery failed: kind={kind} type={type(error).__name__}", flush=True)
            db.finish_project_codex_discovery(project_id, source_id, revision, attempt, error_kind=kind)
    except PermissionError:
        raise BlockingIOError("Codex access changed; this discovery result was discarded.") from None
    finally:
        mutex.release()
    return {"codex_connection": project_codex_connection(db, project_id)}
