"""One bounded, read-only Windows ACC service identity check. No application imports.

The launch record supplies expected arguments, never the current PID. This tool
does not stop processes, change permissions, read process environments or resume
activation. It prints approved identity fields only, never a raw command line.
"""
import argparse
import ctypes
import encodings.utf_16_le  # Load the native-result decoder before installing the file-read guard.
import hashlib
import ipaddress
import json
import ntpath
import os
import re
import stat
import sys
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

PORT = 8012
PROCESS_ACCESS = 0x1000 | 0x100000  # QUERY_LIMITED_INFORMATION | SYNCHRONIZE
MAX_TABLE_BYTES = 1024 * 1024
MAX_COMMAND_BYTES = 32768  # Entire native result, including UNICODE_STRING.
BASE_MAX_COMMAND_ARGUMENTS = 36  # Existing reviewed integrated launch.
MAX_COMMAND_ARGUMENTS = BASE_MAX_COMMAND_ARGUMENTS + 1  # One explicit trailing --today-marketing.
MAX_IMAGE_BYTES = 64 * 1024 * 1024
MAX_SECONDS = 5
DWORD = ctypes.c_uint32
BOOL = ctypes.c_int32
HANDLE = ctypes.c_void_p


class IdentityError(RuntimeError):
    def __init__(self, stage, reason, *, winerror=None, ntstatus=None):
        super().__init__(reason)
        self.stage, self.reason = stage, reason
        self.winerror, self.ntstatus = winerror, ntstatus

    def result(self):
        value = {"status": "FAILED", "attempts": 1, "stage": self.stage, "reason": self.reason}
        if self.winerror is not None:
            value["winerror"] = self.winerror
        if self.ntstatus is not None:
            value["ntstatus"] = f"0x{self.ntstatus & 0xffffffff:08x}"
        return value


class Tcp4(ctypes.Structure):
    _fields_ = [(name, DWORD) for name in ("state", "address", "port", "remote", "remote_port", "pid")]


class Tcp6(ctypes.Structure):
    _fields_ = [("address", ctypes.c_ubyte * 16), ("scope", DWORD), ("port", DWORD),
                ("remote", ctypes.c_ubyte * 16), ("remote_scope", DWORD), ("remote_port", DWORD),
                ("state", DWORD), ("pid", DWORD)]


class UnicodeResult(ctypes.Structure):
    _fields_ = [("length", ctypes.c_uint16), ("maximum", ctypes.c_uint16), ("buffer", ctypes.c_void_p)]


class FileTime(ctypes.Structure):
    _fields_ = [("low", DWORD), ("high", DWORD)]


def windows_path(value):
    if (not isinstance(value, str) or not value or any(ord(c) < 32 for c in value)
            or not re.match(r"^[A-Za-z]:[\\/]", value) or ".." in value.replace("\\", "/").split("/")):
        raise IdentityError("expectation", "An explicit local Windows path is required.")
    return ntpath.normcase(ntpath.normpath(value))


def expected_launch(record, worktree):
    """Validate expected launch metadata without opening its manifest or using its PID."""
    root = windows_path(worktree)
    if not isinstance(record, dict):
        raise IdentityError("expectation", "Invalid launch record.")
    argv = record.get("command")
    manifest = record.get("manifest")
    digest = record.get("manifest_sha256")
    if (not isinstance(argv, list) or len(argv) != 11 or any(not isinstance(a, str) for a in argv)
            or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
            or record.get("providers_enabled") is not False or record.get("credential_loading") is not False):
        raise IdentityError("expectation", "Expected launch metadata is incomplete or outside the approved scope.")
    image = windows_path(argv[0])
    script = windows_path(ntpath.join(root, "tools", "private_acc.py"))
    manifest = windows_path(manifest)
    if not image.endswith(".exe") or not manifest.endswith(".json"):
        raise IdentityError("expectation", "Unexpected executable or manifest path.")
    exact = [argv[0], "-B", script, "serve-owners", "--manifest", manifest,
             "--approve-manifest", digest, "--approve-private-use", "--port", str(PORT)]
    compare_launch(argv, exact, stage="expectation")
    return {"worktree": root, "executable": image, "entrypoint": script,
            "manifest": manifest, "manifest_sha256": digest, "argv": exact}


def compare_launch(actual, expected, *, stage="launch_match"):
    if not isinstance(actual, list) or len(actual) != len(expected):
        raise IdentityError(stage, "Launch arguments do not match the approved service.")
    for index, (left, right) in enumerate(zip(actual, expected)):
        if not isinstance(left, str):
            raise IdentityError(stage, "Launch arguments are invalid.")
        # Path positions differ between the original launcher and the isolated
        # subscription launcher. Classify the approved argument, not its index.
        if isinstance(right,str) and re.match(r'^[A-Za-z]:[\\/]',right):
            try:
                matches = windows_path(left) == windows_path(right)
            except IdentityError:
                matches = False
        else:
            matches = left == right
        if not matches:
            # Never include the actual argument, which could belong to another service.
            raise IdentityError(stage, "Launch arguments do not match the approved service.")


def parse_listener_table(raw, family):
    row_type = Tcp4 if family == 2 else Tcp6 if family == 23 else None
    if row_type is None or not 4 <= len(raw) <= MAX_TABLE_BYTES:
        raise IdentityError("listener_table", "Unsupported or oversized TCP table.")
    count = int.from_bytes(raw[:4], "little")
    stride = ctypes.sizeof(row_type)
    if count > 32768 or 4 + count * stride > len(raw):
        raise IdentityError("listener_table", "Truncated or oversized TCP row array.")
    found = []
    for index in range(count):
        offset = 4 + index * stride
        row = row_type.from_buffer_copy(raw[offset:offset + stride])
        port = int.from_bytes((row.port & 0xffff).to_bytes(2, "little"), "big")
        if port != PORT or row.state != 2:
            continue
        address = (ipaddress.IPv4Address(row.address.to_bytes(4, "little")) if family == 2
                   else ipaddress.IPv6Address(bytes(row.address)))
        found.append((str(address), port, row.pid))
    return found


def select_listener(rows, stage):
    if len(rows) != 1 or rows[0][:2] != ("127.0.0.1", PORT) or rows[0][2] <= 0:
        raise IdentityError(stage, "Exactly one IPv4 loopback listener is required; wildcard, IPv6 or ambiguous bindings are refused.")
    return rows[0][2]


def decode_command_result(raw, base_address):
    """Read only a validated slice of the returned local buffer, never remote memory."""
    header = ctypes.sizeof(UnicodeResult)
    if not header <= len(raw) <= MAX_COMMAND_BYTES:
        raise IdentityError("command_line_read", "Invalid bounded command-line result.")
    value = UnicodeResult.from_buffer_copy(raw[:header])
    offset = (value.buffer or 0) - base_address
    if (not value.length or value.length % 2 or value.maximum % 2 or value.length > value.maximum
            or offset < header or offset + value.maximum > len(raw)):
        raise IdentityError("command_line_read", "Command-line result is outside its local buffer.")
    try:
        text = raw[offset:offset + value.length].decode("utf-16-le", "strict")
    except UnicodeError:
        raise IdentityError("command_line_read", "Invalid command-line encoding.") from None
    if "\0" in text:
        raise IdentityError("command_line_read", "Invalid command-line framing.")
    return text


class WindowsMetadata:
    """Minimal Windows API surface. No CIM, process mutation or memory-read access."""
    def __init__(self):
        if os.name != "nt":
            raise IdentityError("platform", "The native verifier requires Windows.")
        try:
            # Restrict DLL lookup to Windows system libraries, not the workspace.
            self.kernel = ctypes.WinDLL("kernel32.dll", use_last_error=True, winmode=0x800)
            self.ip = ctypes.WinDLL("iphlpapi.dll", use_last_error=True, winmode=0x800)
            self.shell = ctypes.WinDLL("shell32.dll", use_last_error=True, winmode=0x800)
            self.nt = ctypes.WinDLL("ntdll.dll", use_last_error=True, winmode=0x800)
            self.query_command = getattr(self.nt, "NtQueryInformationProcess")
        except (OSError, AttributeError):
            raise IdentityError("native_symbols", "Required native metadata API is unavailable; no fallback attempted.") from None
        self.ip.GetExtendedTcpTable.argtypes = [ctypes.c_void_p, ctypes.POINTER(DWORD), BOOL, DWORD, DWORD, DWORD]
        self.ip.GetExtendedTcpTable.restype = DWORD
        self.kernel.OpenProcess.argtypes = [DWORD, BOOL, DWORD]
        self.kernel.OpenProcess.restype = HANDLE
        self.kernel.CloseHandle.argtypes = [HANDLE]
        self.kernel.CloseHandle.restype = BOOL
        self.kernel.GetProcessId.argtypes = [HANDLE]
        self.kernel.GetProcessId.restype = DWORD
        self.kernel.WaitForSingleObject.argtypes = [HANDLE, DWORD]
        self.kernel.WaitForSingleObject.restype = DWORD
        self.kernel.QueryFullProcessImageNameW.argtypes = [HANDLE, DWORD, ctypes.c_wchar_p, ctypes.POINTER(DWORD)]
        self.kernel.QueryFullProcessImageNameW.restype = BOOL
        self.kernel.GetProcessTimes.argtypes = [HANDLE] + [ctypes.POINTER(FileTime)] * 4
        self.kernel.GetProcessTimes.restype = BOOL
        self.query_command.argtypes = [HANDLE, DWORD, ctypes.c_void_p, DWORD, ctypes.POINTER(DWORD)]
        self.query_command.restype = ctypes.c_int32
        self.shell.CommandLineToArgvW.argtypes = [ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_int)]
        self.shell.CommandLineToArgvW.restype = ctypes.POINTER(ctypes.c_wchar_p)
        self.kernel.LocalFree.argtypes = [ctypes.c_void_p]
        self.kernel.LocalFree.restype = ctypes.c_void_p

    def table(self, family):
        size = DWORD()
        status = self.ip.GetExtendedTcpTable(None, ctypes.byref(size), False, family, 3, 0)
        if status != 122:
            raise IdentityError("listener_size", "TCP table sizing failed.", winerror=status)
        if not 4 <= size.value <= MAX_TABLE_BYTES:
            raise IdentityError("listener_size", "TCP table exceeds the approved buffer bound.")
        capacity = size.value
        buffer = ctypes.create_string_buffer(capacity)
        status = self.ip.GetExtendedTcpTable(buffer, ctypes.byref(size), False, family, 3, 0)
        if status != 0:
            raise IdentityError("listener_read", "TCP table retrieval failed; no retry attempted.", winerror=status)
        if not 4 <= size.value <= capacity:
            raise IdentityError("listener_read", "Invalid TCP table result length.")
        return parse_listener_table(buffer.raw[:size.value], family)

    @contextmanager
    def process(self, pid):
        handle = self.kernel.OpenProcess(PROCESS_ACCESS, False, pid)
        if not handle:
            raise IdentityError("process_open", "Limited process metadata access was denied.", winerror=ctypes.get_last_error())
        try:
            yield handle
        finally:
            self.kernel.CloseHandle(handle)

    def identity(self, handle):
        state = self.kernel.WaitForSingleObject(handle, 0)
        if state != 258:
            raise IdentityError("process_liveness", "The process exited or its liveness could not be verified.",
                                winerror=ctypes.get_last_error() if state == 0xffffffff else None)
        pid = self.kernel.GetProcessId(handle)
        if not pid:
            raise IdentityError("process_identity", "Cannot identify the opened process.", winerror=ctypes.get_last_error())
        buffer = ctypes.create_unicode_buffer(32768)
        size = DWORD(len(buffer))
        if not self.kernel.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            raise IdentityError("process_image", "Cannot query the executable path.", winerror=ctypes.get_last_error())
        if not 0 < size.value < len(buffer):
            raise IdentityError("process_image", "Invalid executable path result.")
        times = [FileTime() for _ in range(4)]
        if not self.kernel.GetProcessTimes(handle, *[ctypes.byref(t) for t in times]):
            raise IdentityError("process_creation", "Cannot query process creation time.", winerror=ctypes.get_last_error())
        created = (times[0].high << 32) | times[0].low
        if created <= 0:
            raise IdentityError("process_creation", "Invalid process creation identity.")
        return {"pid": pid, "created": created, "image": windows_path(buffer.value)}

    def command_arguments(self, handle):
        size = DWORD()
        status = self.query_command(handle, 60, None, 0, ctypes.byref(size))
        if (status & 0xffffffff) not in (0xc0000004, 0xc0000023):
            raise IdentityError("command_line_size", "The bounded native command-line query is unavailable or unsupported.", ntstatus=status)
        if not ctypes.sizeof(UnicodeResult) <= size.value <= MAX_COMMAND_BYTES:
            raise IdentityError("command_line_size", "Command-line query exceeds the approved 32 KiB result bound.")
        capacity = size.value
        buffer = ctypes.create_string_buffer(capacity)
        status = self.query_command(handle, 60, buffer, capacity, ctypes.byref(size))
        if status != 0:
            raise IdentityError("command_line_read", "Native command-line retrieval failed; no retry attempted.", ntstatus=status)
        if not ctypes.sizeof(UnicodeResult) <= size.value <= capacity:
            raise IdentityError("command_line_read", "Invalid native command-line result length.")
        text = decode_command_result(buffer.raw[:size.value], ctypes.addressof(buffer))
        count = ctypes.c_int()
        argv = self.shell.CommandLineToArgvW(text, ctypes.byref(count))
        if not argv:
            raise IdentityError("command_line_parse", "Cannot parse the candidate launch arguments.", winerror=ctypes.get_last_error())
        try:
            if not 1 <= count.value <= MAX_COMMAND_ARGUMENTS:
                raise IdentityError("command_line_parse", "Unexpected number of candidate launch arguments.")
            arguments = [argv[index] for index in range(count.value)]
            if count.value > BASE_MAX_COMMAND_ARGUMENTS and (
                    arguments[-1] != "--today-marketing" or arguments.count("--today-marketing") != 1):
                raise IdentityError("command_line_parse", "The additional launch slot requires one trailing --today-marketing flag.")
            # This only permits bounded decoding. verify_service still compares
            # EVERY argument with the separately approved launch, including this
            # flag. An existing 36-argument approval cannot authorize the feature.
            return arguments
        finally:
            self.kernel.LocalFree(ctypes.cast(argv, ctypes.c_void_p))


def executable_fingerprint(path):
    """Bounded on-disk executable identity; not an attestation of process memory."""
    path = Path(path)
    try:
        for part in (path, *path.parents):
            info = part.lstat()
            if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
                raise IdentityError("executable_file", "Redirected executable paths are refused.")
        before = path.stat()
        if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= MAX_IMAGE_BYTES:
            raise IdentityError("executable_file", "Executable is not a bounded regular file.")
        signature = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns)
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            if signature(os.fstat(stream.fileno())) != signature(before):
                raise IdentityError("executable_file", "Executable identity changed while opening.")
            total = 0
            while True:
                data = stream.read(min(1024 * 1024, MAX_IMAGE_BYTES + 1 - total))
                if not data:
                    break
                total += len(data)
                if total > MAX_IMAGE_BYTES:
                    raise IdentityError("executable_file", "Executable read exceeded its bound.")
                digest.update(data)
            if signature(os.fstat(stream.fileno())) != signature(before) or total != before.st_size:
                raise IdentityError("executable_file", "Executable changed while reading.")
        if signature(path.stat()) != signature(before):
            raise IdentityError("executable_file", "Executable identity changed after reading.")
        return {"device": str(before.st_dev), "file_id": str(before.st_ino), "size": before.st_size,
                "mtime_ns": before.st_mtime_ns, "sha256": digest.hexdigest(), "scope": "on_disk_executable"}
    except OSError as exc:
        raise IdentityError("executable_file", "Cannot verify the executable file.", winerror=getattr(exc, "winerror", None)) from None


def verify_service(expected, *, api=None, fingerprint=executable_fingerprint, clock=time.monotonic):
    deadline = clock() + MAX_SECONDS

    def check_time():
        if clock() >= deadline:
            raise IdentityError("time_budget", "Native identity verification exceeded its dispatch budget; no retry attempted.")

    api = api if api is not None else WindowsMetadata()

    def listeners():
        check_time()
        ipv4 = api.table(2)
        check_time()
        ipv6 = api.table(23)
        check_time()
        return ipv4 + ipv6

    pid = select_listener(listeners(), "listener_before")
    with api.process(pid) as handle:
        check_time()
        before = api.identity(handle)
        if before["pid"] != pid or before["image"] != expected["executable"]:
            raise IdentityError("process_match", "The listener process does not match the approved executable.")
        check_time()
        compare_launch(api.command_arguments(handle), expected["argv"])
        check_time()
        image = fingerprint(expected["executable"])
        check_time()
        if select_listener(listeners(), "listener_after") != pid:
            raise IdentityError("listener_changed", "Listener ownership changed during verification.")
        after = api.identity(handle)
        if before != after:
            raise IdentityError("process_changed", "Process identity changed during verification.")
        if fingerprint(expected["executable"]) != image:
            raise IdentityError("executable_changed", "Executable file identity changed during verification.")
        if api.identity(handle) != before:
            raise IdentityError("process_changed", "Process identity changed before verification completed.")
        check_time()
    created = datetime(1601, 1, 1, tzinfo=timezone.utc) + timedelta(microseconds=before["created"] // 10)
    return {"status": "VERIFIED", "attempts": 1, "checked_at_utc": datetime.now(timezone.utc).isoformat(),
            "listener": {"address": "127.0.0.1", "port": PORT, "pid": pid},
            "process": {"pid": pid, "creation_filetime": str(before["created"]), "created_at_utc": created.isoformat(),
                        "executable": expected["executable"], "executable_file": image, "stable_and_alive": True},
            "worktree": expected["worktree"], "entrypoint": expected["entrypoint"], "mode": "serve-owners",
            "manifest": {"path": expected["manifest"], "sha256_argument": expected["manifest_sha256"], "contents_checked": False},
            "launch_arguments_match": True, "process_access": f"0x{PROCESS_ACCESS:08x}", "listener_snapshots": 2,
            "activation_resumed": False}


def verification_audit(allowed_reads):
    """Constrain the standalone live check to its record and approved executable."""
    allowed = frozenset(windows_path(str(path)) for path in allowed_reads)
    mutations = {"os.remove", "os.rename", "os.mkdir", "os.rmdir", "os.link", "os.symlink",
                 "os.truncate", "os.chmod", "os.chown", "os.utime", "os.system", "os.startfile",
                 "os.startfile/2", "os.posix_spawn", "os.exec", "os.fork", "subprocess.Popen"}

    def audit(event, args):
        if event.startswith("socket.") or event.startswith("sqlite3.") or event in mutations:
            raise IdentityError("read_only_guard", "An operation outside native read-only identity verification was refused.")
        if event == "open":
            path, mode, flags = args
            if (any(c in str(mode or "") for c in "wax+")
                    or (flags or 0) & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)):
                raise IdentityError("read_only_guard", "File writes are forbidden during identity verification.")
            if not isinstance(path, (str, bytes, os.PathLike)) or windows_path(os.fsdecode(path)) not in allowed:
                raise IdentityError("read_only_guard", "An unapproved file read was refused.")
    return audit


def main(argv=None, *, install_audit=True):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--launch-record", required=True)
    parser.add_argument("--expected-executable", required=True)
    parser.add_argument("--expected-manifest", required=True)
    parser.add_argument("--expected-manifest-sha256", required=True)
    args = parser.parse_args(argv)
    try:
        root = Path(__file__).absolute().parent.parent
        # This is the existing workspace launch-metadata record, not a private store.
        record_path = Path(args.launch_record).absolute()
        if windows_path(str(record_path)) != windows_path(str(root / ".test-tmp/today-activation/runtime-process.json")):
            raise IdentityError("expectation", "Only the approved workspace launch record may be read.")
        if install_audit:
            sys.addaudithook(verification_audit((record_path, args.expected_executable)))
        record = read_launch_record(record_path)
        expected = expected_launch(record, str(root))
        if (expected["executable"] != windows_path(args.expected_executable)
                or expected["manifest"] != windows_path(args.expected_manifest)
                or expected["manifest_sha256"] != args.expected_manifest_sha256):
            raise IdentityError("expectation", "Launch metadata differs from the explicitly approved executable or manifest.")
        result = verify_service(expected)
        code = 0
    except IdentityError as exc:
        result, code = exc.result(), 1
    except Exception as exc:
        # Exception messages could contain paths or unapproved process data.
        result, code = {"status": "FAILED", "attempts": 1, "stage": "unexpected_failure", "error_type": type(exc).__name__}, 1
    print(json.dumps(result, ensure_ascii=True, indent=2))
    return code


def read_launch_record(path):
    """Read bounded workspace launch metadata without following a redirected path."""
    for part in (path, *path.parents):
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
            raise IdentityError("expectation", "Redirected launch metadata is refused.")
    before = path.stat()
    if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= MAX_COMMAND_BYTES:
        raise IdentityError("expectation", "Invalid launch metadata file.")
    signature = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns)
    with path.open("rb") as stream:
        if signature(os.fstat(stream.fileno())) != signature(before):
            raise IdentityError("expectation", "Launch metadata changed while opening.")
        raw = stream.read(MAX_COMMAND_BYTES + 1)
        if len(raw) != before.st_size or signature(os.fstat(stream.fileno())) != signature(before):
            raise IdentityError("expectation", "Launch metadata changed while reading.")
    if signature(path.stat()) != signature(before):
        raise IdentityError("expectation", "Launch metadata changed after reading.")
    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise IdentityError("expectation", "Duplicate launch metadata field.")
            value[key] = item
        return value
    try:
        return json.loads(raw.decode("utf8"), object_pairs_hook=unique)
    except (ValueError, UnicodeError):
        raise IdentityError("expectation", "Invalid launch metadata encoding or JSON.") from None


if __name__ == "__main__":
    raise SystemExit(main())
