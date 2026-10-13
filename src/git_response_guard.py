"""Single-process fencing for transmission of authorized Git evidence.

All Git permission mutations take the same database-keyed fence. HTTPS connects
without evidence before taking it; permission is checked while holding it, then
headers/body are sent without releasing it. Disconnect either precedes that send
(which is rejected), or commits after it. Waiting for provider headers/body never
holds this fence or a SQLite transaction. Already sent evidence cannot be recalled.
This is for ACC's single ThreadingHTTPServer process, not multi-process workers.
"""

import http.client
import os
import threading
import urllib.error
import urllib.request
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass


_FENCES = {}
_FENCES_LOCK = threading.Lock()
_RESPONSE_AUTHORIZATION = ContextVar("git_response_authorization", default=None)


class GitAuthorizationChanged(RuntimeError):
    """Safe failure: no derived reply may be published under this authorization."""


@contextmanager
def git_authorization_fence(database_path):
    key = os.path.normcase(os.path.abspath(database_path))
    with _FENCES_LOCK:
        fence = _FENCES.setdefault(key, threading.RLock())
    with fence:
        yield


@dataclass(frozen=True)
class GitResponseAuthorization:
    db: object
    project_id: str
    source_id: str
    revision: int

    def check(self):
        try:
            self.db.check_git_response_authorization(self.project_id, self.source_id, self.revision)
        except PermissionError:
            raise GitAuthorizationChanged("Repository authorization changed; retry with current permissions.") from None

    @contextmanager
    def transmission(self):
        # The check and the entire request transmission are serialized with
        # revoke/grant/permission updates. No SQL transaction spans this yield.
        with git_authorization_fence(self.db.path):
            self.check()
            yield

    def open(self, request, timeout):
        if request.full_url != "https://api.openai.com/v1/responses":
            raise GitAuthorizationChanged("Authorized Git evidence has no permitted provider destination.")
        authorization = self

        class FencedHTTPSConnection(http.client.HTTPSConnection):
            def _send_output(self, message_body=None, encode_chunked=False):
                # DNS/TLS/proxy connection setup contains no Git evidence.
                # Preconnect so Disconnect is not blocked by that setup.
                if self.sock is None:
                    self.connect()
                with authorization.transmission():
                    super()._send_output(message_body, encode_chunked=encode_chunked)

        class FencedHTTPSHandler(urllib.request.HTTPSHandler):
            def https_open(self, req):
                return self.do_open(FencedHTTPSConnection, req, context=self._context)

        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                # No redirected request, fallback transport or automatic retry
                # may bypass the destination and transmission fence.
                raise urllib.error.HTTPError(req.full_url, code, "Provider redirect rejected", headers, fp)

        return urllib.request.build_opener(FencedHTTPSHandler(), NoRedirect()).open(request, timeout=timeout)


@contextmanager
def git_response_authorization(authorization):
    token = _RESPONSE_AUTHORIZATION.set(authorization)
    try:
        yield
    finally:
        _RESPONSE_AUTHORIZATION.reset(token)


def open_conversation_request(request, timeout):
    authorization = _RESPONSE_AUTHORIZATION.get()
    if authorization is not None:
        return authorization.open(request, timeout)
    return urllib.request.urlopen(request, timeout=timeout)


def has_git_response_authorization():
    return _RESPONSE_AUTHORIZATION.get() is not None
