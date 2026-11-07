"""Read-only, explicitly authorized local Git snapshots for Connected Context."""

import os
import re
import stat
import subprocess
import time
import hashlib
import json
import copy
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path, PureWindowsPath

from .connected_context_security import is_sensitive_path, validate_connected_text
from .db import now


class LocalGitSnapshotError(RuntimeError):
    """A safe local-Git capture failure that does not disclose repository data."""


_GIT_TIMEOUT_SECONDS = 5
_CAPTURE_DEADLINE = ContextVar("local_git_capture_deadline", default=None)
_AUTHORIZATION_CHECK = ContextVar("local_git_authorization_check", default=None)
_LINKED_GIT_AUTHORIZATION = ContextVar("explicit_linked_git_authorization", default=None)


@contextmanager
def git_authorization_guard(check):
    token = _AUTHORIZATION_CHECK.set(check)
    try:
        check()
        yield
    finally:
        _AUTHORIZATION_CHECK.reset(token)


def _check_authorization():
    check = _AUTHORIZATION_CHECK.get()
    if check is not None:
        check()


@contextmanager
def git_capture_budget(seconds):
    """Bound one in-process capture without changing other request threads."""
    deadline = time.monotonic() + seconds
    previous = _CAPTURE_DEADLINE.get()
    token = _CAPTURE_DEADLINE.set(min(deadline, previous) if previous is not None else deadline)
    try:
        yield
    finally:
        _CAPTURE_DEADLINE.reset(token)


def _capture_timeout():
    deadline = _CAPTURE_DEADLINE.get()
    remaining = _GIT_TIMEOUT_SECONDS if deadline is None else min(_GIT_TIMEOUT_SECONDS, deadline - time.monotonic())
    if remaining <= 0:
        raise LocalGitSnapshotError("Git metadata capture timed out.")
    return remaining

_GIT_CONFIG_BYTES_LIMIT = 65_536
_GIT_METADATA_ENTRY_LIMIT = 10_000
_INDEX_COMMAND = ("ls-files", "--stage", "--debug", "-z", "--cached", "--")
_STAGED_COMMAND = (
    "diff-index", "--cached", "--raw", "-z", "--no-ext-diff", "--no-textconv",
    "--no-renames", "--ignore-submodules=all", "HEAD", "--",
)
_ALLOWED_GIT_COMMANDS = frozenset({
    ("rev-parse", "--show-toplevel"), ("branch", "--show-current"),
    ("rev-parse", "HEAD"), ("log", "-1", "--format=%H%x00%s%x00%cI"),
    _INDEX_COMMAND, _STAGED_COMMAND,
})
_INDEX_STAT = re.compile(
    rb"  ctime: (\d+):(\d+)\n  mtime: (\d+):(\d+)\n"
    rb"  dev: \d+\tino: \d+\n  uid: \d+\tgid: \d+\n"
    rb"  size: (\d+)\tflags: [0-9a-fA-F]+\n"
)


def authorize_local_git_repository(db, source_key, label, project_id, repository_path):
    """Register and bind one user-approved repository root to one BUILD project."""
    root = _authorized_git_root(repository_path)
    source = db.register_connected_source(
        source_key,
        "local_git",
        label,
        {"read_only": True, "scopes": ["repository_metadata", "working_tree_status"]},
    )
    try:
        existing = db.connected_local_git_repository(source["id"])
    except KeyError:
        existing = None
    if existing and (existing["project_id"] != project_id or existing["repository_path"] != str(root)):
        raise ValueError("This local Git source already has a different authorized repository or project.")
    db.link_connected_source_to_project(source["id"], project_id)
    repository = db.authorize_connected_local_git_repository(source["id"], project_id, str(root))
    return {"source": source, "repository": repository}


def capture_local_git_snapshot(db, source_id, *, authorization_revision=None):
    """Capture fixed Git metadata from the one root previously authorized for this source."""
    source = db.get_connected_source(source_id)
    if source["kind"] != "local_git":
        raise ValueError("This connected source is not a local Git repository.")
    if source["status"] != "active":
        raise PermissionError("Connected source authorization is not active.")
    if not {"repository_metadata", "working_tree_status"}.issubset(source["permissions"]["scopes"]):
        raise PermissionError("Repository metadata permission scopes are not active.")
    authorization = db.connected_local_git_repository(source_id)
    current = db.get_project_git_connection(authorization["project_id"])
    revision = current["authorization_revision"] if authorization_revision is None else authorization_revision
    with git_authorization_guard(lambda: db.check_git_capture_authorization(source_id, revision)):
        return _collect_local_git_snapshot(db, source_id, authorization, revision)


def _collect_local_git_snapshot(db, source_id, authorization, revision):
    root = _authorized_git_root(authorization["repository_path"])
    evidence = _read_local_git_evidence(root)
    head = evidence["repository"]["head_commit"]
    latest_commit = evidence["repository"]["latest_commit"]
    captured_at = now()
    _check_authorization()
    with db.git_capture_write(source_id, revision):
        snapshot = db.store_connected_snapshot(
            source_id,
            evidence,
            "local_git_status",
            external_record_id=head,
            observed_at=captured_at,
        )
        snapshot_id = snapshot["id"]
        commit_statement = _commit_statement(evidence["repository"])
        working_tree_statement = _working_tree_statement(evidence["working_tree"])
        context_items = [
            db.store_connected_context_item(
                source_id,
                authorization["project_id"],
                "local development repository",
                "implementation_report",
                "unknown",
                commit_statement,
                1.0,
                [snapshot_id],
                observed_at=latest_commit["timestamp"],
                last_verified_at=captured_at,
                evidence_locators={snapshot_id: "repository.latest_commit"},
            ),
            db.store_connected_context_item(
                source_id,
                authorization["project_id"],
                "local development repository",
                "observation",
                "unknown",
                working_tree_statement,
                1.0,
                [snapshot_id],
                observed_at=captured_at,
                last_verified_at=captured_at,
                evidence_locators={snapshot_id: "working_tree"},
            ),
        ]
        db.record_project_git_capture(source_id, success=True, snapshot_id=snapshot_id, authorization_revision=revision)
        return {"repository": authorization, "snapshot": snapshot, "context_items": context_items}


def _read_local_git_evidence(root, *, hash_and_date_only=False):
    branch = _git_text(root, "branch", "--show-current")
    detached_head = not bool(branch)
    head = _git_text(root, "rev-parse", "HEAD")
    operation = ("log", "-1", "--format=%H%x00%s%x00%cI")
    # The hash/date profile restricts the existing allowlisted operation before
    # subprocess dispatch. It does not add an operation or accept a custom format.
    raw = (_git_bytes(root, *operation, hash_and_date_only=True) if hash_and_date_only
           else _git_bytes(root, *operation))
    commit_parts = raw.split(b"\x00")
    if len(commit_parts) != (2 if hash_and_date_only else 3) or not all(commit_parts):
        raise LocalGitSnapshotError("The authorized repository did not return complete commit metadata.")
    latest_commit = {"hash": _decode(commit_parts[0]), "timestamp": _decode(commit_parts[-1]).strip()}
    branch = _safe_repository_text(branch)
    if not hash_and_date_only:
        latest_commit["message"] = _safe_repository_text(_decode(commit_parts[1]))
    changes, excluded_change_count, excluded_tracked_path_count = _working_tree_changes(root)
    evidence = {
        "repository": {
            "branch": branch or None,
            "detached_head": detached_head,
            "head_commit": head,
            "latest_commit": latest_commit,
        },
        "working_tree": {
            "detection": "tracked_index_and_filesystem_metadata",
            "clean": False if changes or excluded_change_count else (None if excluded_tracked_path_count else True),
            "change_count": len(changes),
            "excluded_change_count": excluded_change_count,
            "excluded_tracked_path_count": excluded_tracked_path_count,
            "changes": changes,
        },
    }
    return evidence


def _authorized_git_root(repository_path):
    path = Path(repository_path)
    if not path.is_absolute() or any(part == ".." for part in path.parts):
        raise LocalGitSnapshotError("The authorized repository path is unavailable.")
    try:
        root = _canonical_directory(path)
    except (OSError, RuntimeError) as error:
        raise LocalGitSnapshotError("The authorized repository path is unavailable.") from error
    if not root.is_dir():
        raise LocalGitSnapshotError("The authorized repository path is unavailable.")
    reported_root = _git_text(root, "rev-parse", "--show-toplevel")
    try:
        reported_path = _canonical_directory(Path(reported_root))
        if os.path.normcase(str(reported_path)) != os.path.normcase(str(root)):
            raise LocalGitSnapshotError("The authorized path is not the repository root.")
    except (OSError, RuntimeError) as error:
        raise LocalGitSnapshotError("The authorized repository path is unavailable.") from error
    return root


def _canonical_directory(path):
    # Windows sandboxes can deny GetFinalPathNameByHandle even for readable roots.
    # Reject reparse components explicitly rather than accepting unresolved links.
    canonical = Path(os.path.normcase(os.path.abspath(path)))
    for component in (canonical, *canonical.parents):
        metadata = component.lstat()
        if stat.S_ISLNK(metadata.st_mode) or getattr(metadata, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
            raise LocalGitSnapshotError("Repository roots containing links are not permitted.")
    return canonical


def _git_text(root, *arguments):
    return _decode(_git_bytes(root, *arguments)).strip()


def _git_bytes(root, *arguments, hash_and_date_only=False):
    _check_authorization()
    _capture_timeout()
    if tuple(arguments) not in _ALLOWED_GIT_COMMANDS:
        raise LocalGitSnapshotError("The requested Git operation is not permitted.")
    if type(hash_and_date_only) is not bool or (hash_and_date_only and tuple(arguments) != ("log", "-1", "--format=%H%x00%s%x00%cI")):
        raise LocalGitSnapshotError("Hash/date projection applies only to the fixed latest-commit operation.")
    dispatched_arguments = ("log", "-1", "--format=%H%x00%cI") if hash_and_date_only else arguments
    metadata_identity = _preflight_repository_metadata(root)
    executable, environment = _git_execution_options(root)
    try:
        completed = subprocess.run(
            [
                str(executable), "--no-pager", "--no-optional-locks", "--no-replace-objects",
                "-c", "core.fsmonitor=false", "-c", f"core.hooksPath={os.devnull}",
                "-c", "core.pager=", "-c", f"core.attributesFile={os.devnull}",
                "-c", "core.untrackedCache=false", "-c", "diff.external=",
                "-c", "log.showSignature=false", "-c", "log.mailmap=false",
                "-c", "diff.ignoreSubmodules=all", "-c", "submodule.recurse=false",
                "-c", "fetch.recurseSubmodules=false", "-c", "protocol.allow=never",
                "-C", os.fspath(root), *dispatched_arguments,
            ],
            check=False,
            shell=False,
            cwd=str(executable.parent),
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=_capture_timeout(),
        )
    except FileNotFoundError as error:
        raise LocalGitSnapshotError("Git is not available for the authorized repository.") from error
    except subprocess.TimeoutExpired as error:
        raise LocalGitSnapshotError("Git metadata capture timed out.") from error
    except OSError as error:
        raise LocalGitSnapshotError("Git metadata capture could not run.") from error
    if completed.returncode:
        raise LocalGitSnapshotError("Git metadata is unavailable for the authorized repository.")
    _check_authorization()
    if _preflight_repository_metadata(root) != metadata_identity:
        raise LocalGitSnapshotError("Git metadata changed during collection; try a fresh check.")
    return completed.stdout


def _preflight_repository_metadata(root):
    """Reject private-file config includes and metadata roots lacking explicit authorization."""
    linked = _LINKED_GIT_AUTHORIZATION.get()
    if linked is not None:
        return _preflight_linked_metadata(root, linked)
    metadata_root = root / ".git"
    try:
        directory = metadata_root.lstat()
        if (not stat.S_ISDIR(directory.st_mode) or _is_reparse_metadata(directory)
                or directory.st_dev != root.lstat().st_dev):
            raise LocalGitSnapshotError("Git metadata must be a directory inside the authorized repository.")
        identity = _git_metadata_identity(metadata_root)
        for name in ("objects", "objects/info"):
            directory = metadata_root / name
            if directory.exists():
                _canonical_directory(directory)
        for name in ("commondir", "objects/info/alternates", "objects/info/http-alternates"):
            try:
                (metadata_root / name).lstat()
            except FileNotFoundError:
                continue
            raise LocalGitSnapshotError("External Git metadata roots require separate authorization.")
        for name in ("config", "config.worktree"):
            _capture_timeout()
            configuration = metadata_root / name
            try:
                metadata = configuration.lstat()
            except FileNotFoundError:
                continue
            _validate_metadata_file(metadata)
            with configuration.open("rb") as handle:
                opened = os.fstat(handle.fileno())
                _validate_metadata_file(opened)
                if (opened.st_dev, opened.st_ino) != (metadata.st_dev, metadata.st_ino):
                    raise LocalGitSnapshotError("Git configuration metadata changed during collection.")
                content = handle.read(_GIT_CONFIG_BYTES_LIMIT + 1)
            if len(content) > _GIT_CONFIG_BYTES_LIMIT:
                raise LocalGitSnapshotError("Git configuration metadata exceeds the capture safety limit.")
            content = content.replace(b"\\\r\n", b"").replace(b"\\\n", b"")
            if re.search(rb'\[\s*include(?:if)?(?:\s|\]|\.|\")', content, flags=re.IGNORECASE):
                raise LocalGitSnapshotError("Git configuration includes require separate authorization.")
        return identity
    except OSError as error:
        raise LocalGitSnapshotError("Git metadata is unavailable for the authorized repository.") from error


def _validate_metadata_file(metadata):
    if (not stat.S_ISREG(metadata.st_mode) or _is_reparse_metadata(metadata)
            or getattr(metadata, "st_nlink", None) != 1
            or not getattr(metadata, "st_ino", None)):
        raise LocalGitSnapshotError("Linked or unverifiable Git metadata is not supported.")


def _git_metadata_identity(metadata_root, *, max_entries=None):
    """Inspect metadata identities only; never follow links or read file bodies."""
    limit=_GIT_METADATA_ENTRY_LIMIT if max_entries is None else min(max_entries,_GIT_METADATA_ENTRY_LIMIT)
    pending = [metadata_root]
    identity = {}
    device = metadata_root.lstat().st_dev
    while pending:
        directory = pending.pop()
        _capture_timeout()
        current = directory.lstat()
        if (not stat.S_ISDIR(current.st_mode) or _is_reparse_metadata(current)
                or not getattr(current, "st_ino", None) or current.st_dev != device):
            raise LocalGitSnapshotError("Linked Git metadata directories are not supported.")
        with os.scandir(directory) as entries:
            for entry in entries:
                _capture_timeout()
                path = Path(entry.path)
                metadata = path.lstat()
                if metadata.st_dev != device:
                    raise LocalGitSnapshotError("Cross-filesystem Git metadata is not supported.")
                if _is_reparse_metadata(metadata):
                    raise LocalGitSnapshotError("Linked Git metadata is not supported.")
                if stat.S_ISDIR(metadata.st_mode):
                    pending.append(path)
                else:
                    _validate_metadata_file(metadata)
                identity[str(path.relative_to(metadata_root))] = (
                    metadata.st_mode, metadata.st_dev, metadata.st_ino, getattr(metadata, "st_nlink", None),
                )
                if len(identity) > limit:
                    raise LocalGitSnapshotError("Git metadata exceeds the collection safety limit.")
    return identity


def _git_execution_options(root):
    """Ignore inherited Git redirects/configuration and never launch Git from the repository."""
    directories = []
    for value in os.environ.get("PATH", os.defpath).split(os.pathsep):
        _capture_timeout()
        path = Path(value.strip('"'))
        if not path.is_absolute():
            continue
        try:
            resolved = _canonical_directory(path)
            if resolved == root or root in resolved.parents:
                continue
        except (OSError, RuntimeError):
            continue
        directories.append(resolved)
    filename = "git.exe" if os.name == "nt" else "git"
    executable = None
    for directory in directories:
        candidate = directory / filename
        try:
            metadata = candidate.lstat()
            if stat.S_ISREG(metadata.st_mode) and not _is_reparse_metadata(metadata) and os.access(candidate, os.X_OK):
                executable = candidate
                break
        except OSError:
            continue
    if executable is None:
        raise LocalGitSnapshotError("Git is not available for the authorized repository.")
    runtime_keys = {"SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE"}
    environment = {key: value for key, value in os.environ.items() if key.upper() in runtime_keys}
    environment.update({
        "PATH": os.pathsep.join(str(directory) for directory in directories),
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_CONFIG_GLOBAL": os.devnull, "GIT_ATTR_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0", "GIT_PAGER": "", "GIT_OPTIONAL_LOCKS": "0",
        "GIT_NO_REPLACE_OBJECTS": "1", "GIT_NO_LAZY_FETCH": "1",
        "NoDefaultCurrentDirectoryInExePath": "1",
    })
    linked = _LINKED_GIT_AUTHORIZATION.get()
    if linked is not None:
        if root != linked.repository:
            raise LocalGitSnapshotError("Linked-worktree root differs from its grant.")
        environment.update(GIT_DIR=str(linked.git_dir), GIT_COMMON_DIR=str(linked.common_dir),
                           GIT_WORK_TREE=str(linked.repository), GIT_INDEX_FILE=str(linked.git_dir / "index"),
                           GIT_GRAFT_FILE=os.devnull)
    return executable, environment


def _working_tree_changes(root):
    """Inspect only index records and lstat metadata; status can execute clean/process filters."""
    staged = _git_bytes(root, *_STAGED_COMMAND).split(b"\x00")
    states = {}
    excluded_paths = set()
    excluded_tracked_paths = set()
    for index in range(0, len(staged) - 1, 2):
        _capture_timeout()
        header, path = staged[index], _decode(staged[index + 1])
        if not header.startswith(b":") or not path:
            raise LocalGitSnapshotError("Git working-tree metadata was malformed.")
        _check_relative_git_path(path)
        if _is_sensitive_path(path):
            excluded_paths.add(path)
        else:
            states[path] = [_decode(header.split()[-1])[:1], " "]
    records = _git_bytes(root, *_INDEX_COMMAND)
    offset = 0
    while offset < len(records):
        _capture_timeout()
        end = records.find(b"\x00", offset)
        if end < 0:
            raise LocalGitSnapshotError("Git index metadata was malformed.")
        header = records[offset:end]
        metadata = _INDEX_STAT.match(records, end + 1)
        if not metadata or b"\t" not in header:
            raise LocalGitSnapshotError("Git index metadata was malformed.")
        offset = metadata.end()
        entry, raw_path = header.split(b"\t", 1)
        fields = entry.split()
        if len(fields) != 3:
            raise LocalGitSnapshotError("Git index metadata was malformed.")
        path = _decode(raw_path)
        _check_relative_git_path(path)
        # Do not inspect protected files, submodule directories, or unsafe path ancestors.
        if _is_sensitive_path(path):
            excluded_tracked_paths.add(path)
            continue
        if fields[2] != b"0":
            states[path] = ["U", "U"]
            continue
        if fields[0] == b"160000":
            continue
        change = _metadata_change(root, path, fields[0], metadata)
        if change:
            states.setdefault(path, [" ", " "])[1] = change
    # Protected tracked entries are not stat'ed. Their existence alone must not imply changes.
    changes = [{"status": "".join(state), "paths": [path]} for path, state in sorted(states.items())]
    return changes, len(excluded_paths), len(excluded_tracked_paths)


def _metadata_change(root, path, mode, metadata):
    _check_relative_git_path(path)
    candidate = root / path
    parent = candidate.parent
    while parent != root:
        try:
            if _is_reparse_metadata(parent.lstat()):
                return "M"
        except FileNotFoundError:
            return "D"
        except OSError as error:
            raise LocalGitSnapshotError("Tracked directory metadata is unavailable.") from error
        parent = parent.parent
    try:
        current = candidate.lstat()
    except FileNotFoundError:
        return "D"
    except OSError as error:
        raise LocalGitSnapshotError("Tracked file metadata is unavailable.") from error
    expected_symlink = mode == b"120000"
    if expected_symlink != stat.S_ISLNK(current.st_mode) or (not expected_symlink and not stat.S_ISREG(current.st_mode)):
        return "T"
    mtime = int(metadata[3]) * 1_000_000_000 + int(metadata[4])
    if current.st_size != int(metadata[5]) or current.st_mtime_ns != mtime:
        return "M"
    return ""


def _check_relative_git_path(path):
    windows_path = PureWindowsPath(path)
    if not path or not Path(path).parts or Path(path).is_absolute() or windows_path.drive or windows_path.root or ".." in windows_path.parts:
        raise LocalGitSnapshotError("Git index contains an unsafe path.")


def _is_sensitive_path(path):
    return is_sensitive_path(path)


def _is_reparse_metadata(metadata):
    return stat.S_ISLNK(metadata.st_mode) or bool(getattr(metadata, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0))


def _safe_repository_text(value):
    try:
        validate_connected_text(value)
    except ValueError:
        return "[Sensitive repository text omitted]"
    return value


def _decode(value):
    return os.fsdecode(value)


def _commit_statement(repository):
    branch = repository["branch"] or "detached HEAD"
    latest = repository["latest_commit"]
    return (
        f"Verified Git observation: HEAD {repository['head_commit'][:12]} is on {branch}. "
        f"Its latest commit reports \"{latest['message']}\" at {latest['timestamp']}. "
        "Git confirms this commit exists; it does not verify the reported work or outcome."
    )


def _working_tree_statement(working_tree):
    if working_tree["clean"] is None:
        return "Verified Git observation: no changes were detected in inspected tracked metadata. Protected tracked paths were not inspected, so overall working-tree cleanliness is unknown. Feature behavior and outcomes remain unverified."
    if working_tree["clean"]:
        return "Verified Git observation: no changes were detected in tracked index and filesystem metadata. File contents were not inspected; feature behavior and outcomes remain unverified."
    visible = working_tree["change_count"]
    excluded = working_tree["excluded_change_count"]
    detail = f" {excluded} sensitive or private path change(s) were excluded from this record." if excluded else ""
    protected = working_tree["excluded_tracked_path_count"]
    if protected:
        detail += f" {protected} protected tracked path(s) were not inspected."
    return (
        f"Verified Git observation: {visible} non-sensitive tracked file change(s) are uncommitted.{detail} "
        "Metadata changes are conservative observations; modified files are unverified work, not proof of completion."
    )


class LinkedWorktreeGrant:
    """Exact code-level grant; construction performs no filesystem access.

    A trusted authorization reader must confirm the same complete binding before
    each access. No HTTP route, startup flag or default source installs this grant.
    """
    def __init__(self, value, approved_sha256):
        fields={"version","source_id","project_owner","project_id","consumer_owner","manifest_sha256",
                "authorization_revision","repository_path","git_dir","common_dir","identities","pointer_hashes","purpose","scopes"}
        if not isinstance(value,dict) or set(value)!=fields or type(value["version"]) is not int or value["version"]!=1:
            raise ValueError("Use an exact linked-worktree grant.")
        if value["purpose"]!="today_project_context" or value["scopes"]!=["repository_metadata","working_tree_status"]:
            raise PermissionError("Use only the reviewed TODAY metadata scopes.")
        if type(value["authorization_revision"]) is not int or value["authorization_revision"]<0:
            raise ValueError("Use an exact source authorization revision.")
        for key in ("source_id","project_owner","project_id","consumer_owner"):
            if not isinstance(value[key],str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",value[key]):
                raise ValueError("Use explicit source/project/owner identities.")
        if not isinstance(value["manifest_sha256"],str) or not re.fullmatch(r"[0-9a-f]{64}",value["manifest_sha256"]):
            raise ValueError("Bind the grant to an exact owner manifest.")
        wire=json.dumps(value,sort_keys=True,separators=(",",":"))
        if hashlib.sha256(wire.encode()).hexdigest()!=approved_sha256:
            raise PermissionError("Linked-worktree grant differs from approval.")
        for name in ("repository_path","git_dir","common_dir"):
            text=value[name]
            if not isinstance(text,str) or not Path(text).is_absolute() or ".." in Path(text).parts or text.startswith(("\\\\","//")) or any(ord(c)<32 for c in text):
                raise ValueError("Use explicit absolute metadata paths.")
        self.repository=Path(os.path.normcase(os.path.abspath(value["repository_path"])))
        self.git_dir=Path(os.path.normcase(os.path.abspath(value["git_dir"])))
        self.common_dir=Path(os.path.normcase(os.path.abspath(value["common_dir"])))
        if self.git_dir.parent!=self.common_dir/"worktrees" or len({self.repository,self.git_dir,self.common_dir})!=3:
            raise ValueError("Authorize one exact linked-worktree registration.")
        identities=value["identities"]
        if not isinstance(identities,dict) or set(identities)!={"repository","git_file","git_dir","common_dir"}:
            raise ValueError("Pin all linked-worktree filesystem identities.")
        for identity in identities.values():
            if not isinstance(identity,list) or len(identity)!=2 or any(not isinstance(x,str) or not x.isdecimal() or int(x)<=0 for x in identity):
                raise ValueError("Use device/inode identities from an approved metadata preflight.")
        hashes=value["pointer_hashes"]
        if not isinstance(hashes,dict) or set(hashes)!={"git_file","commondir","gitdir"} or any(not isinstance(x,str) or not re.fullmatch(r"[0-9a-f]{64}",x) for x in hashes.values()):
            raise ValueError("Pin the exact three worktree pointer files.")
        self._value=copy.deepcopy(value);self.sha256=approved_sha256

    def binding(self):
        return copy.deepcopy(self._value)


def _bounded_metadata_file(path, maximum):
    _check_authorization();_capture_timeout()
    metadata=path.lstat();_validate_metadata_file(metadata)
    if metadata.st_size>maximum:raise LocalGitSnapshotError("Metadata file exceeds its safety limit.")
    with path.open("rb") as handle:
        opened=os.fstat(handle.fileno());_validate_metadata_file(opened)
        if (opened.st_dev,opened.st_ino,opened.st_size,opened.st_mtime_ns)!=(metadata.st_dev,metadata.st_ino,metadata.st_size,metadata.st_mtime_ns):
            raise LocalGitSnapshotError("Metadata identity changed before reading.")
        data=handle.read(maximum+1)
    after=path.lstat()
    if len(data)>maximum or (after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns)!=(metadata.st_dev,metadata.st_ino,metadata.st_size,metadata.st_mtime_ns):
        raise LocalGitSnapshotError("Metadata changed during reading.")
    _check_authorization()
    return data


def _pointer_target(path, data, prefix=""):
    try:text=data.decode("utf8").rstrip("\r\n")
    except UnicodeError:raise LocalGitSnapshotError("Invalid worktree pointer.") from None
    if (not text.startswith(prefix) or not text[len(prefix):] or any(ord(c)<32 for c in text)):
        raise LocalGitSnapshotError("Invalid worktree pointer.")
    target=Path(text[len(prefix):])
    return Path(os.path.normcase(os.path.abspath(target if target.is_absolute() else path.parent/target)))


def _optional_metadata(path):
    try:return path.lstat()
    except FileNotFoundError:return None


def _preflight_linked_metadata(root, grant):
    """Visit only this registration and shared objects/refs; never other worktrees."""
    _check_authorization();_capture_timeout()
    if root!=grant.repository:raise LocalGitSnapshotError("Wrong linked-worktree root.")
    identities=grant._value["identities"]
    from .codex_activity_adapter import _require_local_volume
    for key,path in (("repository",root),("git_dir",grant.git_dir),("common_dir",grant.common_dir)):
        try:_require_local_volume(path)
        except ValueError:raise LocalGitSnapshotError("Metadata roots must be on an approved local volume.") from None
        if _canonical_directory(path)!=path or not path.is_dir():raise LocalGitSnapshotError("Metadata root unavailable.")
        st=path.lstat()
        if [str(st.st_dev),str(st.st_ino)]!=identities[key]:raise LocalGitSnapshotError("Pinned metadata root was replaced.")
    pointer=root/".git";st=pointer.lstat();_validate_metadata_file(st)
    if [str(st.st_dev),str(st.st_ino)]!=identities["git_file"]:raise LocalGitSnapshotError("Worktree pointer was replaced.")
    signature={}
    links=(("git_file",pointer,grant.git_dir,"gitdir: "),
           ("commondir",grant.git_dir/"commondir",grant.common_dir,""),
           ("gitdir",grant.git_dir/"gitdir",pointer,""))
    for name,path,target,prefix in links:
        data=_bounded_metadata_file(path,4096)
        if hashlib.sha256(data).hexdigest()!=grant._value["pointer_hashes"][name] or _pointer_target(path,data,prefix)!=target:
            raise LocalGitSnapshotError("Worktree registration no longer matches approval.")
        signature[name]=hashlib.sha256(data).hexdigest()
    # Validate directory components without following aliases before nested probes.
    for directory in (grant.common_dir/"objects",grant.common_dir/"objects/info",grant.common_dir/"refs",grant.common_dir/"info"):
        st=_optional_metadata(directory)
        if st is not None and (not stat.S_ISDIR(st.st_mode) or _is_reparse_metadata(st)):
            raise LocalGitSnapshotError("Shared metadata directories cannot redirect outside approved roots.")
    # Alternate object stores and grafts can redirect history outside approved roots.
    for path in (grant.common_dir/"commondir",grant.common_dir/"objects/info/alternates",
                 grant.common_dir/"objects/info/http-alternates",grant.common_dir/"info/grafts"):
        if _optional_metadata(path) is not None:raise LocalGitSnapshotError("External history roots are not authorized.")
    for path in (grant.common_dir/"config",grant.git_dir/"config.worktree"):
        if _optional_metadata(path) is not None:
            data=_bounded_metadata_file(path,_GIT_CONFIG_BYTES_LIMIT)
            joined=data.replace(b"\\\r\n",b"").replace(b"\\\n",b"")
            if re.search(rb'\[\s*include(?:if)?(?:\s|\]|\.|\")',joined,re.I):
                raise LocalGitSnapshotError("Git configuration includes require separate authorization.")
            if re.search(rb'(?im)^\s*(?:refStorage|worktreeConfig)\s*=\s*',joined):
                # WorktreeConfig is safe only with the selected per-worktree config;
                # explicit --work-tree overrides any core.worktree setting.
                if re.search(rb'(?im)^\s*refStorage\s*=\s*(?!files\s*$)',joined):
                    raise LocalGitSnapshotError("Unsupported shared reference storage.")
            signature[str(path)]=hashlib.sha256(data).hexdigest()
    # The common root's main HEAD/index/logs/worktrees are deliberately not scanned.
    for tree in (grant.git_dir,grant.common_dir/"objects",grant.common_dir/"refs"):
        if _optional_metadata(tree) is None:continue
        _canonical_directory(tree)
        tree_stat=tree.lstat()
        signature[str(tree)]=(tree_stat.st_dev,tree_stat.st_ino,tree_stat.st_mtime_ns)
        for name,identity in _git_metadata_identity(tree,max_entries=max(0,_GIT_METADATA_ENTRY_LIMIT-len(signature))).items():
            path=tree/name;st=path.lstat()
            signature[str(path)]=(*identity,st.st_size,st.st_mtime_ns)
            if len(signature)>_GIT_METADATA_ENTRY_LIMIT:
                raise LocalGitSnapshotError("Git metadata exceeds the collection safety limit.")
    for name in ("packed-refs","shallow"):
        path=grant.common_dir/name
        st=_optional_metadata(path)
        if st is not None:
            _validate_metadata_file(st)
            signature[str(path)]=(st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns)
    _check_authorization()
    return signature


def collect_authorized_linked_git(grant, check_authorization, *, hash_and_date_only=False):
    """Read-only capture in memory; no source registration, DB, cache or checkpoint writes."""
    if not isinstance(grant,LinkedWorktreeGrant) or not callable(check_authorization):
        raise PermissionError("An explicit linked-worktree source grant is required.")
    if type(hash_and_date_only) is not bool:raise ValueError("Choose an exact metadata projection.")
    def check():
        if check_authorization(grant.binding()) is not True:
            raise PermissionError("Linked-worktree authorization is inactive or changed.")
    check()
    token=_LINKED_GIT_AUTHORIZATION.set(grant)
    try:
        with git_authorization_guard(check),git_capture_budget(_GIT_TIMEOUT_SECONDS):
            before=_preflight_repository_metadata(grant.repository)
            root=_authorized_git_root(str(grant.repository))
            evidence=_read_local_git_evidence(root,hash_and_date_only=hash_and_date_only)
            if _preflight_repository_metadata(root)!=before:
                raise LocalGitSnapshotError("Metadata changed across the capture; no mixed snapshot returned.")
            check();captured_at=now()
            change_list=evidence["working_tree"]["changes"]
            evidence["working_tree"]["changes"]=change_list[:12]
            evidence["working_tree"]["changes_omitted"]=max(0,len(change_list)-12)
            provenance={key:grant._value[key] for key in ("source_id","project_owner","project_id","consumer_owner","manifest_sha256","authorization_revision")}
            provenance.update(grant_sha256=grant.sha256,observed_at=captured_at,captured_at=captured_at,
                verification="observed_git_metadata",collection_mode="hash_date_only" if hash_and_date_only else "legacy_commit_metadata",evidence_sha256=hashlib.sha256(json.dumps(evidence,sort_keys=True,separators=(",",":")).encode()).hexdigest(),metadata_binding_sha256=hashlib.sha256(json.dumps(before,sort_keys=True,separators=(",",":")).encode()).hexdigest())
            return {"provenance":provenance,"evidence":evidence,
                "limitations":["Tracked metadata only; untracked/private contents are excluded.",
                               "Git state does not verify feature completion, tests, deployment or business results."]}
    except (PermissionError,BlockingIOError):raise
    except OSError:
        raise LocalGitSnapshotError("Authorized linked-worktree metadata is unavailable.") from None
    finally:_LINKED_GIT_AUTHORIZATION.reset(token)


def revalidate_linked_git_snapshot(grant, snapshot, check_authorization):
    """Fence the reviewed metadata, including tracked working-tree state; never write."""
    if not isinstance(grant,LinkedWorktreeGrant) or not isinstance(snapshot,dict) or not callable(check_authorization):
        raise PermissionError("Use the original source grant and observation.")
    def check():
        if check_authorization(grant.binding()) is not True:raise PermissionError("Linked-worktree authorization changed.")
    check()
    p=snapshot.get("provenance",{})
    if any(p.get(key)!=grant._value[key] for key in ("source_id","project_owner","project_id","consumer_owner","manifest_sha256","authorization_revision")) or p.get("grant_sha256")!=grant.sha256:
        raise PermissionError("Git observation belongs to another source binding.")
    if hashlib.sha256(json.dumps(snapshot.get("evidence"),sort_keys=True,separators=(",",":")).encode()).hexdigest()!=p.get("evidence_sha256"):
        raise PermissionError("Git observation content changed after capture.")
    token=_LINKED_GIT_AUTHORIZATION.set(grant)
    try:
        with git_authorization_guard(check),git_capture_budget(_GIT_TIMEOUT_SECONDS):
            current=_preflight_repository_metadata(grant.repository)
            if hashlib.sha256(json.dumps(current,sort_keys=True,separators=(",",":")).encode()).hexdigest()!=p.get("metadata_binding_sha256"):
                raise BlockingIOError("Git metadata changed; review a fresh observation.")
            changes,excluded,private=_working_tree_changes(grant.repository)
            working={"detection":"tracked_index_and_filesystem_metadata",
                "clean":False if changes or excluded else (None if private else True),
                "change_count":len(changes),"excluded_change_count":excluded,"excluded_tracked_path_count":private,
                "changes":changes[:12],"changes_omitted":max(0,len(changes)-12)}
            if working!=snapshot["evidence"].get("working_tree") or _preflight_repository_metadata(grant.repository)!=current:
                raise BlockingIOError("Working-tree evidence changed; review a fresh observation.")
            check();return True
    except (PermissionError,BlockingIOError):raise
    except OSError:raise LocalGitSnapshotError("Authorized linked metadata is unavailable.") from None
    finally:_LINKED_GIT_AUTHORIZATION.reset(token)
