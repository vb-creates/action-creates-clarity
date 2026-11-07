"""Synthetic service identity checks only; native functions are replaced by fakes."""
import contextlib
import copy
import ctypes
import io
import json
import stat
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tools import service_identity as s

ROOT = r"C:\approved\integrated"
IMAGE = r"C:\Python314\python.exe"
MANIFEST = r"C:\approved\access\owners.json"


def record(root=ROOT):
    return {"pid": 999, "manifest": MANIFEST, "manifest_sha256": "a" * 64,
            "providers_enabled": False, "credential_loading": False,
            "command": [IMAGE, "-B", root + r"\tools\private_acc.py", "serve-owners", "--manifest", MANIFEST,
                        "--approve-manifest", "a" * 64, "--approve-private-use", "--port", "8012"]}


def table_bytes(*rows):
    return len(rows).to_bytes(4, "little") + b"".join(bytes(row) for row in rows)


def tcp4(address="127.0.0.1", port=8012, pid=4242, state=2):
    import ipaddress
    return s.Tcp4(state, int.from_bytes(ipaddress.IPv4Address(address).packed, "little"),
                  int.from_bytes(port.to_bytes(2, "big"), "little"), 0, 0, pid)


def tcp6(address="::", port=8012, pid=4242):
    import ipaddress
    row = s.Tcp6()
    row.address[:] = ipaddress.IPv6Address(address).packed
    row.port = int.from_bytes(port.to_bytes(2, "big"), "little")
    row.state, row.pid = 2, pid
    return row


class ExtendedLaunchComparisonTests(unittest.TestCase):
    def test_isolated_subscription_launch_compares_all_arguments_including_flag_positions(self):
        expected=[IMAGE,'-I','-B',ROOT+r'\tools\private_acc.py','serve-owners','--manifest',MANIFEST,
            '--approve-manifest','a'*64,'--port','8012','--approve-private-use',
            '--subscription-policy',r'C:\approved\access\subscription.json','--approve-subscription','b'*64]
        s.compare_launch(expected,expected)
        for index in (1,2,3,6,8,10,13,15):
            actual=list(expected);actual[index]='UNAPPROVED_VALUE_DO_NOT_PRINT'
            with self.assertRaises(s.IdentityError) as result:s.compare_launch(actual,expected)
            self.assertNotIn('UNAPPROVED_VALUE',str(result.exception))
        actual=list(expected);actual[3]=expected[3].upper()
        s.compare_launch(actual,expected)


class FakeAPI:
    def __init__(self):
        self.calls, self.opened, self.closed = [], [], []
        self.rows = {2: [("127.0.0.1", 8012, 4242)], 23: []}
        self.process_value = {"pid": 4242, "created": 134000000000000000, "image": s.windows_path(IMAGE)}
        self.identities = []
        self.argv = record()["command"]

    def table(self, family):
        self.calls.append(("table", family))
        return self.rows[family]

    @contextlib.contextmanager
    def process(self, pid):
        self.opened.append(pid)
        try:
            yield "synthetic-handle"
        finally:
            self.closed.append(pid)

    def identity(self, handle):
        self.calls.append(("identity", handle))
        value = self.identities.pop(0) if self.identities else self.process_value
        if isinstance(value, Exception):
            raise value
        return copy.deepcopy(value)

    def command_arguments(self, handle):
        self.calls.append(("command", handle))
        return self.argv


class Function:
    def __init__(self, fn=lambda *args: 1):
        self.fn, self.calls = fn, []

    def __call__(self, *args):
        self.calls.append(args)
        return self.fn(*args)


def fake_libraries():
    names = ("OpenProcess", "CloseHandle", "GetProcessId", "WaitForSingleObject",
             "QueryFullProcessImageNameW", "GetProcessTimes", "LocalFree")
    kernel = SimpleNamespace(**{name: Function() for name in names})
    ip = SimpleNamespace(GetExtendedTcpTable=Function())
    shell = SimpleNamespace(CommandLineToArgvW=Function())
    nt = SimpleNamespace(NtQueryInformationProcess=Function())
    return kernel, ip, shell, nt


def native_with(libs):
    with patch.object(s.os, "name", "nt"), patch.object(ctypes, "WinDLL", create=True, side_effect=libs):
        return s.WindowsMetadata()


class ServiceIdentityTests(unittest.TestCase):
    def setUp(self):
        self.expected = s.expected_launch(record(), ROOT)
        self.api = FakeAPI()
        self.file = {"device": "1", "file_id": "2", "size": 123, "mtime_ns": 456,
                     "sha256": "b" * 64, "scope": "on_disk_executable"}
        self.fingerprint = Mock(return_value=self.file)

    def verify(self, **kwargs):
        return s.verify_service(self.expected, api=self.api, fingerprint=self.fingerprint, **kwargs)

    def test_discovers_current_owner_instead_of_trusting_launch_record_pid(self):
        result = self.verify()
        self.assertEqual(result["process"]["pid"], 4242)
        self.assertNotEqual(result["process"]["pid"], record()["pid"])
        self.assertEqual(self.api.opened, [4242])
        self.assertEqual(self.api.closed, [4242])
        self.assertTrue(result["launch_arguments_match"])
        self.assertFalse(result["manifest"]["contents_checked"])
        self.assertEqual(result["process_access"], "0x00101000")
        self.assertEqual(self.api.calls.count(("table", 2)), 2)
        self.assertEqual(self.api.calls.count(("table", 23)), 2)
        self.assertEqual(self.api.calls.count(("command", "synthetic-handle")), 1)
        self.assertNotIn("command", result)

    def test_exact_loopback_only_and_all_conflicting_bindings_fail_closed(self):
        for rows in ([], [("0.0.0.0", 8012, 4242)], [("127.0.0.2", 8012, 4242)],
                     [("127.0.0.1", 8012, 4242)] * 2, [("127.0.0.1", 8012, 0)]):
            self.api.rows[2] = rows
            with self.subTest(rows=rows), self.assertRaises(s.IdentityError):
                self.verify()
        self.assertEqual(self.api.opened, [])

    def test_ipv6_listener_conflict_is_not_ignored(self):
        for address in ("::", "::1", "::ffff:127.0.0.1"):
            self.api.rows[23] = [(address, 8012, 4242)]
            with self.subTest(address=address), self.assertRaises(s.IdentityError):
                self.verify()
        self.assertEqual(self.api.opened, [])

    def test_tcp_parsing_decodes_network_byte_order_and_filters_unrelated_rows(self):
        self.assertEqual(ctypes.sizeof(s.Tcp4), 24)
        self.assertEqual(ctypes.sizeof(s.Tcp6), 56)
        data = table_bytes(tcp4(port=8000), tcp4(), tcp4(state=5))
        self.assertEqual(s.parse_listener_table(data, 2), [("127.0.0.1", 8012, 4242)])
        self.assertEqual(s.parse_listener_table(table_bytes(tcp6()), 23), [("::", 8012, 4242)])

    def test_malformed_or_oversized_tables_fail_without_allocation(self):
        for data in (b"", (1).to_bytes(4, "little"), (32769).to_bytes(4, "little"), bytes(s.MAX_TABLE_BYTES + 1)):
            with self.subTest(length=len(data)), self.assertRaises(s.IdentityError):
                s.parse_listener_table(data, 2)
        with self.assertRaises(s.IdentityError):
            s.parse_listener_table(bytes(4), 999)

    def test_pid_change_after_open_fails_and_closes_handle(self):
        calls = 0
        def changing(family):
            nonlocal calls
            calls += 1
            return [("127.0.0.1", 8012, 4242 if calls < 3 else 4343)] if family == 2 else []
        self.api.table = changing
        with self.assertRaises(s.IdentityError) as error:
            self.verify()
        self.assertEqual(error.exception.stage, "listener_changed")
        self.assertEqual(self.api.closed, [4242])

    def test_process_creation_change_or_exit_is_rejected(self):
        before = self.api.process_value
        for next_value in ({**before, "created": before["created"] + 1}, s.IdentityError("process_liveness", "Exited")):
            self.api.identities = [before, next_value]
            with self.assertRaises(s.IdentityError):
                self.verify()
        self.assertEqual(len(self.api.closed), 2)

    def test_exit_during_final_executable_check_is_rejected(self):
        self.api.identities = [self.api.process_value, self.api.process_value, s.IdentityError("process_liveness", "Exited")]
        with self.assertRaises(s.IdentityError):
            self.verify()
        self.assertEqual(self.api.closed, [4242])

    def test_wrong_image_fails_before_querying_command_line(self):
        self.api.process_value["image"] = s.windows_path(r"C:\other\python.exe")
        with self.assertRaises(s.IdentityError):
            self.verify()
        self.assertFalse(any(call[0] == "command" for call in self.api.calls))
        self.fingerprint.assert_not_called()

    def test_wrong_worktree_manifest_port_and_extra_flags_are_rejected_without_echo(self):
        for index, value in ((2, r"C:\other\tools\private_acc.py"), (5, r"C:\other\owners.json"),
                             (7, "c" * 64), (10, "8000")):
            self.api.argv = record()["command"]
            self.api.argv[index] = value
            with self.subTest(index=index), self.assertRaises(s.IdentityError):
                self.verify()
        self.api.argv = record()["command"] + ["UNAPPROVED_SECRET_SENTINEL"]
        with self.assertRaises(s.IdentityError) as error:
            self.verify()
        self.assertNotIn("UNAPPROVED_SECRET_SENTINEL", json.dumps(error.exception.result()))

    def test_missing_command_line_is_never_replaced_by_historical_metadata(self):
        self.api.argv = None
        with self.assertRaises(s.IdentityError):
            self.verify()
        self.assertEqual(self.api.closed, [4242])

    def test_expected_record_must_match_absolute_entrypoint_and_port(self):
        for index, value in ((2, r"C:\other\tools\private_acc.py"), (3, "run"), (10, "8000")):
            data = record()
            data["command"][index] = value
            with self.subTest(index=index), self.assertRaises(s.IdentityError):
                s.expected_launch(data, ROOT)
        for path in (r"relative\file.exe", r"\\server\python.exe", r"C:\approved\..\other", "C:\\bad\npath"):
            with self.assertRaises(s.IdentityError):
                s.windows_path(path)

    def test_process_file_change_and_time_budget_fail_without_retry(self):
        self.fingerprint.side_effect = [self.file, {**self.file, "file_id": "3"}]
        with self.assertRaises(s.IdentityError) as error:
            self.verify()
        self.assertEqual(error.exception.stage, "executable_changed")
        self.api.calls.clear()
        with self.assertRaises(s.IdentityError) as error:
            self.verify(clock=Mock(side_effect=[0, 6]))
        self.assertEqual(error.exception.stage, "time_budget")
        self.assertEqual(self.api.calls, [])

    def test_native_bindings_load_system_dlls_and_request_only_query_synchronize(self):
        libs = fake_libraries()
        libs[0].OpenProcess.fn = lambda *args: 77
        with patch.object(s.os, "name", "nt"), patch.object(ctypes, "WinDLL", create=True, side_effect=libs) as load:
            api = s.WindowsMetadata()
        self.assertEqual([call.args[0] for call in load.call_args_list], ["kernel32.dll", "iphlpapi.dll", "shell32.dll", "ntdll.dll"])
        self.assertTrue(all(call.kwargs["winmode"] == 0x800 for call in load.call_args_list))
        with api.process(4242):
            pass
        self.assertEqual(libs[0].OpenProcess.calls, [(0x101000, False, 4242)])
        self.assertEqual(libs[0].CloseHandle.calls, [(77,)])
        self.assertEqual(s.PROCESS_ACCESS & (1 | 8 | 16 | 32 | 512), 0)

    def test_missing_native_query_symbol_fails_without_fallback(self):
        libs = list(fake_libraries())
        libs[3] = SimpleNamespace()
        with self.assertRaises(s.IdentityError) as error:
            native_with(libs)
        self.assertEqual(error.exception.stage, "native_symbols")

    def test_native_table_sizing_and_retrieval_have_no_growth_retry(self):
        libs = fake_libraries()
        data = table_bytes(tcp4())
        def get(buffer, size, ordered, family, group, reserved):
            self.assertEqual((family, group, reserved), (2, 3, 0))
            size._obj.value = len(data)
            if buffer is None:
                return 122
            ctypes.memmove(buffer, data, len(data))
            return 0
        libs[1].GetExtendedTcpTable.fn = get
        api = native_with(libs)
        self.assertEqual(api.table(2), [("127.0.0.1", 8012, 4242)])
        self.assertEqual(len(libs[1].GetExtendedTcpTable.calls), 2)
        libs[1].GetExtendedTcpTable.calls.clear()
        def growth(buffer, size, *args):
            size._obj.value = 100
            return 122
        libs[1].GetExtendedTcpTable.fn = growth
        with self.assertRaises(s.IdentityError):
            api.table(2)
        self.assertEqual(len(libs[1].GetExtendedTcpTable.calls), 2)

    def test_oversized_native_table_is_rejected_after_sizing(self):
        libs = fake_libraries()
        def huge(buffer, size, *args):
            size._obj.value = s.MAX_TABLE_BYTES + 1
            return 122
        libs[1].GetExtendedTcpTable.fn = huge
        api = native_with(libs)
        with self.assertRaises(s.IdentityError):
            api.table(2)
        self.assertEqual(len(libs[1].GetExtendedTcpTable.calls), 1)

    def test_native_command_query_is_class_60_bounded_and_frees_argv(self):
        libs = fake_libraries()
        text = '"C:\\Python314\\python.exe" -B "C:\\approved\\integrated\\tools\\private_acc.py"'
        payload = text.encode("utf-16-le") + b"\0\0"
        needed = ctypes.sizeof(s.UnicodeResult) + len(payload)
        def query(handle, group, buffer, capacity, size):
            self.assertEqual((handle, group), (77, 60))
            size._obj.value = needed
            if buffer is None:
                self.assertEqual(capacity, 0)
                return ctypes.c_int32(0xc0000004).value
            self.assertLessEqual(capacity, 32768)
            header = s.UnicodeResult(len(payload) - 2, len(payload), ctypes.addressof(buffer) + ctypes.sizeof(s.UnicodeResult))
            ctypes.memmove(buffer, ctypes.byref(header), ctypes.sizeof(header))
            ctypes.memmove(header.buffer, payload, len(payload))
            return 0
        libs[3].NtQueryInformationProcess.fn = query
        expected_argv = (ctypes.c_wchar_p * 3)(IMAGE, "-B", ROOT + r"\tools\private_acc.py")
        def split(value, count):
            self.assertEqual(value, text)
            count._obj.value = 3
            return ctypes.cast(expected_argv, ctypes.POINTER(ctypes.c_wchar_p))
        libs[2].CommandLineToArgvW.fn = split
        api = native_with(libs)
        self.assertEqual(api.command_arguments(77), list(expected_argv))
        self.assertEqual(len(libs[3].NtQueryInformationProcess.calls), 2)
        self.assertEqual(len(libs[0].LocalFree.calls), 1)

    def test_unsupported_or_oversized_command_query_is_not_retried(self):
        for status, size in ((0xc0000003, 0), (0xc0000022, 0), (0xc0000004, 32769)):
            libs = fake_libraries()
            def query(handle, group, buffer, capacity, output):
                output._obj.value = size
                return ctypes.c_int32(status).value
            libs[3].NtQueryInformationProcess.fn = query
            api = native_with(libs)
            with self.subTest(status=status, size=size), self.assertRaises(s.IdentityError):
                api.command_arguments(77)
            self.assertEqual(len(libs[3].NtQueryInformationProcess.calls), 1)
            self.assertEqual(libs[2].CommandLineToArgvW.calls, [])

    def test_native_argument_limit_accepts_36_and_marketing_37_but_rejects_38_and_compares_every_argument(self):
        for count in (36, 37, 38):
            with self.subTest(count=count):
                libs = fake_libraries()
                arguments = [IMAGE, *[f"synthetic-{index}" for index in range(count - 1)]]
                if count == 37:
                    arguments[-1] = '--today-marketing'
                text = " ".join(arguments)
                payload = text.encode("utf-16-le") + b"\0\0"
                needed = ctypes.sizeof(s.UnicodeResult) + len(payload)
                def query(handle, group, buffer, capacity, size):
                    self.assertEqual((handle, group), (77, 60))
                    size._obj.value = needed
                    if buffer is None:
                        return ctypes.c_int32(0xc0000004).value
                    header = s.UnicodeResult(len(payload) - 2, len(payload), ctypes.addressof(buffer) + ctypes.sizeof(s.UnicodeResult))
                    ctypes.memmove(buffer, ctypes.byref(header), ctypes.sizeof(header))
                    ctypes.memmove(header.buffer, payload, len(payload))
                    return 0
                libs[3].NtQueryInformationProcess.fn = query
                argv = (ctypes.c_wchar_p * count)(*arguments)
                def split(value, output):
                    self.assertEqual(value, text)
                    output._obj.value = count
                    return ctypes.cast(argv, ctypes.POINTER(ctypes.c_wchar_p))
                libs[2].CommandLineToArgvW.fn = split
                api = native_with(libs)
                if count <= 37:
                    actual = api.command_arguments(77)
                    self.assertEqual(actual, arguments)
                    s.compare_launch(actual, arguments)
                    for index in range(count):
                        changed = list(actual)
                        changed[index] = "UNAPPROVED_VALUE_DO_NOT_PRINT"
                        with self.assertRaises(s.IdentityError):
                            s.compare_launch(changed, arguments)
                else:
                    with self.assertRaises(s.IdentityError) as failure:
                        api.command_arguments(77)
                    self.assertEqual(failure.exception.stage, "command_line_parse")
                self.assertEqual(len(libs[3].NtQueryInformationProcess.calls), 2)
                self.assertEqual(len(libs[0].LocalFree.calls), 1)

    def test_command_result_must_be_valid_utf16_inside_returned_local_buffer(self):
        base, header = 10000, ctypes.sizeof(s.UnicodeResult)
        payload = "synthetic".encode("utf-16-le") + b"\0\0"
        raw = bytes(s.UnicodeResult(len(payload) - 2, len(payload), base + header)) + payload
        self.assertEqual(s.decode_command_result(raw, base), "synthetic")
        for length, maximum, pointer in ((3, 4, base + header), (4, 2, base + header),
                                         (4, 4, base - 1), (4, 4, base + 100000)):
            malformed = bytes(s.UnicodeResult(length, maximum, pointer)) + payload
            with self.assertRaises(s.IdentityError):
                s.decode_command_result(malformed, base)
        with self.assertRaises(s.IdentityError):
            s.decode_command_result(bytes(32769), base)

    def test_actual_api_identity_checks_zero_wait_and_creation_filetime(self):
        libs = fake_libraries()
        libs[0].WaitForSingleObject.fn = lambda handle, timeout: 258
        libs[0].GetProcessId.fn = lambda handle: 4242
        def image(handle, flags, buffer, size):
            buffer.value = IMAGE
            size._obj.value = len(IMAGE)
            return 1
        def times(handle, created, *others):
            created._obj.low, created._obj.high = 123, 456
            return 1
        libs[0].QueryFullProcessImageNameW.fn = image
        libs[0].GetProcessTimes.fn = times
        api = native_with(libs)
        value = api.identity(77)
        self.assertEqual(value["created"], (456 << 32) | 123)
        self.assertEqual(value["image"], s.windows_path(IMAGE))
        self.assertEqual(libs[0].WaitForSingleObject.calls, [(77, 0)])
        libs[0].WaitForSingleObject.fn = lambda *args: 0
        with self.assertRaises(s.IdentityError):
            api.identity(77)

    def test_cli_expected_fields_must_match_record_before_live_verification(self):
        root = str(Path(s.__file__).absolute().parent.parent)
        args = ["--launch-record", str(Path(root) / ".test-tmp/today-activation/runtime-process.json"),
                "--expected-executable", IMAGE, "--expected-manifest", MANIFEST, "--expected-manifest-sha256", "c" * 64]
        with patch.object(s, "read_launch_record", return_value=record(root)), patch.object(s, "verify_service") as verify, \
                contextlib.redirect_stdout(io.StringIO()) as stdout:
            self.assertEqual(s.main(args, install_audit=False), 1)
        verify.assert_not_called()
        self.assertEqual(json.loads(stdout.getvalue())["stage"], "expectation")

    def test_cli_never_prints_unexpected_exception_text(self):
        root = str(Path(s.__file__).absolute().parent.parent)
        args = ["--launch-record", str(Path(root) / ".test-tmp/today-activation/runtime-process.json"),
                "--expected-executable", IMAGE, "--expected-manifest", MANIFEST, "--expected-manifest-sha256", "a" * 64]
        with patch.object(s, "read_launch_record", return_value=record(root)), \
                patch.object(s, "verify_service", side_effect=RuntimeError("SECRET_SENTINEL")), \
                contextlib.redirect_stdout(io.StringIO()) as stdout:
            self.assertEqual(s.main(args, install_audit=False), 1)
        self.assertNotIn("SECRET_SENTINEL", stdout.getvalue())

    def test_file_hashing_is_bounded_and_change_detected_using_synthetic_stream(self):
        payload = b"synthetic executable only"
        info = SimpleNamespace(st_dev=1, st_ino=2, st_size=len(payload), st_mtime_ns=3,
                               st_mode=stat.S_IFREG | 0o400, st_file_attributes=0)
        stream = io.BytesIO(payload)
        stream.fileno = lambda: 999
        path = Mock(parents=[])
        path.lstat.return_value = info
        path.stat.return_value = info
        path.open.return_value = stream
        with patch.object(s, "Path", return_value=path), patch.object(s.os, "fstat", return_value=info):
            result = s.executable_fingerprint("synthetic.exe")
        self.assertEqual(result["size"], len(payload))
        self.assertEqual(result["file_id"], "2")
        info.st_file_attributes = 0x400
        with patch.object(s, "Path", return_value=path), self.assertRaises(s.IdentityError):
            s.executable_fingerprint("synthetic.exe")

    def test_read_only_guard_allows_only_record_and_executable_reads(self):
        import os
        audit = s.verification_audit((IMAGE, r"C:\approved\launch-record.json"))
        audit("open", (IMAGE, "r", os.O_RDONLY))
        audit("open", (r"C:\approved\launch-record.json", "r", os.O_RDONLY))
        for path in (r"C:\private\key.key", r"C:\private\store.sqlite3", r"C:\private\journal.jsonl", r"C:\private\.env"):
            with self.assertRaises(s.IdentityError):
                audit("open", (path, "r", os.O_RDONLY))
        for mode, flags in (("w", os.O_WRONLY), ("r+", os.O_RDWR), ("x", os.O_CREAT), ("a", os.O_APPEND)):
            with self.assertRaises(s.IdentityError):
                audit("open", (IMAGE, mode, flags))
        for event in ("socket.connect", "socket.getaddrinfo", "sqlite3.connect", "subprocess.Popen", "os.rename", "os.chmod", "os.mkdir"):
            with self.assertRaises(s.IdentityError):
                audit(event, ())

    def test_cold_interpreter_decodes_native_result_under_unchanged_read_guard_without_native_calls(self):
        import subprocess
        import sys
        script = '''
import ctypes, sys
from tools import service_identity as s
sys.addaudithook(s.verification_audit([]))
text = "synthetic command only"
encoded = text.encode("utf-16-le")
n = ctypes.sizeof(s.UnicodeResult)
buffer = ctypes.create_string_buffer(n + len(encoded))
header = s.UnicodeResult.from_buffer(buffer)
header.length = header.maximum = len(encoded)
header.buffer = ctypes.addressof(buffer) + n
ctypes.memmove(header.buffer, encoded, len(encoded))
assert s.decode_command_result(buffer.raw, ctypes.addressof(buffer)) == text
try:
    open(r"C:\\synthetic\\forbidden.key", "rb")
except s.IdentityError as error:
    assert error.stage == "read_only_guard"
else:
    raise AssertionError("The read allowlist was weakened")
print("synthetic decoder passed; guard unchanged; native API calls zero")
'''
        result = subprocess.run([sys.executable, "-B", "-c", script],
                                cwd=Path(s.__file__).absolute().parent.parent,
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "synthetic decoder passed; guard unchanged; native API calls zero")

    def test_native_command_failure_after_sizing_never_retries(self):
        libs = fake_libraries()
        def query(handle, group, buffer, capacity, size):
            size._obj.value = 100
            return ctypes.c_int32(0xc0000004 if buffer is None else 0xc0000022).value
        libs[3].NtQueryInformationProcess.fn = query
        api = native_with(libs)
        with self.assertRaises(s.IdentityError) as error:
            api.command_arguments(77)
        self.assertEqual(error.exception.stage, "command_line_read")
        self.assertEqual(len(libs[3].NtQueryInformationProcess.calls), 2)
        self.assertEqual(libs[2].CommandLineToArgvW.calls, [])

    def test_native_query_denied_never_requests_stronger_process_rights(self):
        libs = fake_libraries()
        libs[0].OpenProcess.fn = lambda *args: 0
        api = native_with(libs)
        with self.assertRaises(s.IdentityError) as error:
            with api.process(4242):
                self.fail("Denied process was opened")
        self.assertEqual(error.exception.stage, "process_open")
        self.assertEqual(libs[0].OpenProcess.calls, [(0x101000, False, 4242)])
        self.assertEqual(libs[0].CloseHandle.calls, [])


if __name__ == "__main__":
    unittest.main()
