"""Founder-run, console-only credential installation; never binds or uses it."""
import ctypes
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = ROOT / '.tmp/founder-onboarding-dcd0ae1b34484cf29ccd62f0df317727'
FILENAME = 'openai-founder-evaluation.key'
MAX_BYTES = 1000


class Refused(RuntimeError):
    pass


class Windows:
    def __init__(self):
        if os.name != 'nt': raise Refused('Windows is required.')
        self.kernel = ctypes.WinDLL('kernel32', use_last_error=True, winmode=0x800)
        self.adv = ctypes.WinDLL('advapi32', use_last_error=True, winmode=0x800)
        self.kernel.LocalFree.argtypes = [ctypes.c_void_p]
        self.kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        self.kernel.GetStdHandle.argtypes = [ctypes.c_uint32]
        self.kernel.GetStdHandle.restype = ctypes.c_void_p
        self.kernel.GetConsoleMode.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]
        self.kernel.FlushConsoleInputBuffer.argtypes = [ctypes.c_void_p]

    def sddl(self, path):
        size = ctypes.c_uint32()
        self.adv.GetFileSecurityW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32,
            ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32)]
        self.adv.GetFileSecurityW(str(path), 4, None, 0, ctypes.byref(size))
        if not 0 < size.value <= 65536: raise Refused('Privacy metadata unavailable.')
        buffer = ctypes.create_string_buffer(size.value)
        if not self.adv.GetFileSecurityW(str(path), 4, buffer, size.value, ctypes.byref(size)):
            raise Refused('Privacy metadata unavailable.')
        output = ctypes.c_void_p()
        self.adv.ConvertSecurityDescriptorToStringSecurityDescriptorW.argtypes = [ctypes.c_void_p,
            ctypes.c_uint32, ctypes.c_uint32, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
        if not self.adv.ConvertSecurityDescriptorToStringSecurityDescriptorW(buffer, 1, 4, ctypes.byref(output), None):
            raise Refused('Privacy metadata unavailable.')
        try: return ctypes.wstring_at(output)
        finally: self.kernel.LocalFree(output)

    def console(self):
        if sys.stdin is not sys.__stdin__ or not all(s.isatty() for s in (sys.stdin, sys.stdout, sys.stderr)):
            raise Refused('Use a separate interactive Windows terminal; redirected input/output is refused.')
        for number in (-10, -11, -12):
            mode = ctypes.c_uint32()
            if not self.kernel.GetConsoleMode(self.kernel.GetStdHandle(number & 0xffffffff), ctypes.byref(mode)):
                raise Refused('An actual Windows console is required; no echoed-input fallback.')

    def flush_input(self):
        if not self.kernel.FlushConsoleInputBuffer(self.kernel.GetStdHandle((-10) & 0xffffffff)):
            raise Refused('Console input cleanup failed; installation refused.')

    def write_new(self, path, secret, sid):
        # Protected DACL is supplied AT exclusive creation. No inherited-public
        # window, chmod-after-write, overwrite, read access or secret read-back.
        descriptor = ctypes.c_void_p()
        self.adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [ctypes.c_wchar_p,
            ctypes.c_uint32, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
        if not self.adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(
                'D:P(A;;FA;;;SY)(A;;FA;;;' + sid + ')', 1, ctypes.byref(descriptor), None):
            raise Refused('Cannot prepare credential-file protection.')
        class Attributes(ctypes.Structure):
            _fields_ = [('size', ctypes.c_uint32), ('descriptor', ctypes.c_void_p), ('inherit', ctypes.c_int)]
        attributes = Attributes(ctypes.sizeof(Attributes), descriptor, 0)
        self.kernel.CreateFileW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32,
            ctypes.POINTER(Attributes), ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]
        self.kernel.CreateFileW.restype = ctypes.c_void_p
        try:
            handle = self.kernel.CreateFileW(str(path), 0x40000000, 0, ctypes.byref(attributes), 1, 0x80, None)
        finally: self.kernel.LocalFree(descriptor)
        if handle == ctypes.c_void_p(-1).value:
            raise Refused('Exclusive file creation refused; existing files are never overwritten.')
        try:
            self.kernel.WriteFile.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32,
                ctypes.POINTER(ctypes.c_uint32), ctypes.c_void_p]
            self.kernel.FlushFileBuffers.argtypes = [ctypes.c_void_p]
            written = ctypes.c_uint32()
            buffer = (ctypes.c_ubyte * len(secret)).from_buffer(secret)
            if not self.kernel.WriteFile(handle, buffer, len(secret), ctypes.byref(written), None) or written.value != len(secret):
                raise Refused('Write failed; the new protected file may be incomplete. Do not overwrite or use it.')
            if not self.kernel.FlushFileBuffers(handle):
                raise Refused('Durability verification failed; do not bind or use the new file.')
        finally: self.kernel.CloseHandle(handle)


def check_acl(sddl, *, file=False):
    rules = re.findall(r'\(A;([^;]*);([^;]*);;;([^;)]+)\)', sddl)
    principals = {r[2] for r in rules}
    users = principals - {'SY'}
    if (not sddl.startswith('D:P') or len(rules) != 2 or sddl.count('(') != 2
            or len(users) != 1 or not next(iter(users)).startswith('S-1-5-')
            or 'SY' not in principals or any(r[1] != 'FA' for r in rules)
            or file and any(r[0] for r in rules)):
        raise Refused('Expected only protected current-owner and SYSTEM access.')
    return next(iter(users))


def private_target(windows):
    # Same existing preview-directory/path/parent privacy guard; no ACL change,
    # folder creation, database opening or token-vault access.
    from tools.founder_onboarding.runtime import private_directory
    folder = private_directory(ROOT / '.tmp', resume=FOLDER)
    sid = check_acl(windows.sddl(folder))
    return folder / FILENAME, sid


def masked_input(windows):
    import msvcrt
    windows.console()  # Refuse before accepting even one secret character.
    value = bytearray()
    invalid = False
    sys.stdout.write('Paste ACC-Founder-Evaluation key here (masked), then press Enter: ')
    sys.stdout.flush()
    try:
        while True:
            char = msvcrt.getwch()  # Windows no-echo console input; never stdin/readline/getpass fallback.
            if char in ('\r', '\n'): break
            if char in ('\x03', '\x1b'): raise KeyboardInterrupt
            if char in ('\x00', '\xe0'):
                msvcrt.getwch()
                continue
            if char == '\b':
                if value:
                    value.pop(); sys.stdout.write('\b \b'); sys.stdout.flush()
                continue
            if not 33 <= ord(char) <= 126 or len(value) >= MAX_BYTES:
                invalid = True
                continue
            value.append(ord(char))
            sys.stdout.write('*'); sys.stdout.flush()
        sys.stdout.write('\n')
        if invalid: raise Refused('Input refused. Use only the single-line API key; no key was printed.')
        return value
    except BaseException:
        value[:] = b'\x00' * len(value)
        raise
    finally:
        try:
            windows.flush_input()  # Do not leave a multi-line paste queued for a shell.
        except BaseException:
            value[:] = b'\x00' * len(value)
            raise


def valid_shape(value):
    return (isinstance(value, bytearray) and 40 <= len(value) <= MAX_BYTES and value[:3] == b'sk-'
        and all(48 <= c <= 57 or 65 <= c <= 90 or 97 <= c <= 122 or c in (45, 95) for c in value))


def install(windows, *, reader=masked_input):
    path, sid = private_target(windows)
    if os.path.lexists(path): raise Refused('Destination already exists; nothing will be overwritten or read.')
    secret = reader(windows)
    try:
        if not valid_shape(secret): raise Refused('Input is not a single-line OpenAI-key-shaped value; nothing installed.')
        # Revalidate privacy/path immediately before exclusive creation.
        if private_target(windows) != (path, sid): raise Refused('Destination privacy changed; nothing installed.')
        windows.write_new(path, secret, sid)
        if check_acl(windows.sddl(path), file=True) != sid:
            raise Refused('New-file privacy verification failed; do not bind or use it.')
        return metadata(windows)
    finally:
        if isinstance(secret, bytearray): secret[:] = b'\x00' * len(secret)


def metadata(windows):
    path, sid = private_target(windows)
    present = os.path.lexists(path)
    if present:
        if path.is_symlink() or path.is_junction() or not path.is_file() or path.resolve() != path.absolute():
            raise Refused('Redirected or unsupported credential path refused.')
        if check_acl(windows.sddl(path), file=True) != sid: raise Refused('Credential privacy changed.')
    return {'credential_label': 'ACC-Founder-Evaluation', 'path': str(path), 'present': present,
        'privacy': 'protected owner and SYSTEM only' if present else 'destination directory verified',
        'nonempty': path.stat().st_size > 0 if present else False, 'contents_read_back': False,
        'api_validity': 'not checked', 'bound': False, 'api_requests': 0}


def main(args=None):
    # Never let argparse print an accidentally supplied secret argument.
    args = sys.argv[1:] if args is None else args
    if args not in ([], ['--check']):
        print('Use no arguments to install, or --check for metadata. Never pass a key on the command line.')
        return 2
    def offline(event, values):
        if event in {'socket.connect', 'socket.bind', 'socket.getaddrinfo', 'subprocess.Popen', 'sqlite3.connect'}:
            raise Refused('Network, subprocesses and database access are disabled in this installer.')
        if event == 'open' and isinstance(values[0], (str, bytes, os.PathLike)):
            if Path(os.fsdecode(values[0])).suffix.lower() == '.key':
                raise Refused('Credential content reads are disabled; installation uses a new write-only handle.')
    sys.addaudithook(offline)
    try:
        windows = Windows()
        result = metadata(windows) if args else install(windows)
        print(json.dumps(result))
        return 0
    except KeyboardInterrupt:
        print('\nCancelled. No key value was displayed. No binding or API request occurred.')
        return 1
    except Exception:
        # Exception messages/tracebacks might include input from a failing local
        # dependency. Only fixed diagnostics may reach the terminal/logs.
        print('Installation/check stopped. No existing file was overwritten. Do not use any incomplete new file; request a metadata-only check. No binding or API request occurred.')
        return 1


if __name__ == '__main__':
    sys.path.insert(0, str(ROOT))
    raise SystemExit(main())
