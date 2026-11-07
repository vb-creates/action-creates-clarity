"""Read-only, on-Send Notion MCP context. No model, startup fetch or scheduler.

OAuth is independent of the desktop connector. Only this pinned remote server
is contacted; tools are selected locally, never delegated to the model.
"""
import base64
import copy
import ctypes
import hashlib
import json
import os
import re
import secrets
import threading
import time
import uuid
from contextlib import nullcontext
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler
from urllib.error import HTTPError, URLError

from .brain_dump_memory import term_spans
from .connected_context_security import validate_transcript_text
from .owner_config import digest
from .project_history import stamp
from .today_project_context import ProjectContextEnvelope, ContextBudgetExceeded

ENDPOINT = "https://mcp.notion.com/mcp"
CALLBACK = "http://127.0.0.1:8012/api/project-context/notion/callback"
MAX_RESPONSE = 1_048_576
READ_TOOLS = {"get_self", "get_tool_access", "search", "fetch"}
FAILURE_CODES = {"connection_or_response", "request_timeout", "sign_in_required", "access_denied", "rate_limited",
                 "tool_unavailable", "protocol_response", "search_shape", "wrong_workspace", "wrong_page_identity",
                 "invalid_page_identity", "existing_plan_access_required", "retrieval_time_bound", "local_validation_failed",
                 "required_read_tools_missing", "unsupported_protocol", "invalid_stream", "response_bound"}


def failure_code(error):
    code=error.code if isinstance(error,Unavailable) else "local_validation_failed"
    return code if code in FAILURE_CODES else "local_validation_failed"


class Unavailable(RuntimeError):
    def __init__(self, code):
        self.code=code
        super().__init__("Notion is unavailable ("+code+"); saved ACC words are preserved.")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise Unavailable("redirect_refused")


def request(url, body=None, headers=None):
    """No proxy/redirect, bounded TLS and response; never print remote errors."""
    parsed=urlsplit(url)
    if parsed.scheme!="https" or parsed.netloc!="mcp.notion.com" or parsed.fragment or parsed.username:
        raise Unavailable("unapproved_endpoint")
    req=Request(url,data=body,headers=headers or {},method="GET" if body is None else "POST")
    try:
        with build_opener(ProxyHandler({}),NoRedirect()).open(req,timeout=5) as response:
            result_headers=dict(response.headers)
            if "text/event-stream" in response.headers.get("Content-Type",""):
                size=0
                while size<=MAX_RESPONSE:
                    line=response.readline(MAX_RESPONSE-size+1);size+=len(line)
                    if not line:break
                    if line.startswith(b"data:"):
                        value=json.loads(line[5:].strip())
                        if isinstance(value,dict) and ("result" in value or "error" in value):
                            return value,result_headers
                raise Unavailable("invalid_stream")
            raw=response.read(MAX_RESPONSE+1)
            if len(raw)>MAX_RESPONSE:raise Unavailable("response_bound")
            return (json.loads(raw) if raw else {}),result_headers
    except Unavailable:
        raise
    except HTTPError as error:
        raise Unavailable({401:"sign_in_required",403:"access_denied",429:"rate_limited"}.get(error.code,"connection_or_response")) from None
    except (TimeoutError, URLError) as error:
        reason=getattr(error,"reason",error)
        raise Unavailable("request_timeout" if isinstance(reason,TimeoutError) else "connection_or_response") from None
    except Exception:
        raise Unavailable("connection_or_response") from None


def protect(raw, *, decrypt=False):
    """Windows current-user DPAPI only; no plaintext credential fallback."""
    if os.name!="nt":raise Unavailable("windows_credential_store_required")
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_=[("cbData",wintypes.DWORD),("pbData",ctypes.POINTER(ctypes.c_ubyte))]
    data=ctypes.create_string_buffer(raw)
    source=Blob(len(raw),ctypes.cast(data,ctypes.POINTER(ctypes.c_ubyte)));target=Blob()
    crypt=ctypes.WinDLL("crypt32",use_last_error=True)
    kernel=ctypes.WinDLL("kernel32",use_last_error=True)
    function=crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    function.argtypes=[ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(Blob)]
    function.restype=wintypes.BOOL
    kernel.LocalFree.argtypes=[ctypes.c_void_p];kernel.LocalFree.restype=ctypes.c_void_p
    if not function(ctypes.byref(source),None,None,None,None,1,ctypes.byref(target)):
        raise Unavailable("credential_protection_failed")
    try:return ctypes.string_at(target.pbData,target.cbData)
    finally:kernel.LocalFree(target.pbData)


class CredentialStore:
    def __init__(self,path,binding):
        self.path=Path(path);self.binding=binding
        root=Path(__file__).absolute().parent.parent
        if (not self.path.is_absolute() or self.path.suffix!=".dpapi" or self.path.is_relative_to(root)
                or any(p.is_symlink() or p.is_junction() for p in (self.path,*self.path.parents))):
            raise Unavailable("private_credential_path_required")

    def load(self):
        try:
            with self.path.open("rb") as file:raw=file.read(65537)
            if len(raw)>65536:raise ValueError()
            value=json.loads(protect(raw,decrypt=True))
            if value["binding"]!=self.binding:raise ValueError()
            return value
        except Exception:
            raise Unavailable("sign_in_required") from None

    def save(self,value):
        # Activation prepares the private parent ACL. Never create a permissive
        # directory, copy another app's auth, or write plaintext on failure.
        if not self.path.parent.is_dir():raise Unavailable("private_credential_directory_required")
        raw=protect(json.dumps({**value,"binding":self.binding}).encode())
        temporary=self.path.with_name(self.path.name+"."+secrets.token_hex(8)+".tmp")
        try:
            with temporary.open("xb") as file:
                file.write(raw);file.flush();os.fsync(file.fileno())
            os.replace(temporary,self.path)
        finally:
            if temporary.exists():temporary.unlink()


def tool_data(result):
    if not isinstance(result,dict) or result.get("isError"):raise Unavailable("tool_unavailable")
    if isinstance(result.get("structuredContent"),dict):return result["structuredContent"]
    texts=[item.get("text","") for item in result.get("content",[]) if item.get("type")=="text"]
    text="\n".join(texts)
    try:return json.loads(text)
    except ValueError:return {"text":text}


class NotionMCP:
    def __init__(self,store,*,transport=request,clock=time.time):
        self.store,self.transport,self.clock=store,transport,clock
        self.pending=None;self.session=None;self.protocol="2025-06-18";self.sequence=0
        self.tools={};self.lock=threading.RLock()
        self.deadline=None

    def _json(self,path,value):
        return self.transport("https://mcp.notion.com"+path,json.dumps(value).encode(),{"Content-Type":"application/json"})[0]

    def sign_in(self):
        # Public client registration and PKCE; no API key or client secret.
        value=self._json("/register",{"client_name":"ACC read-only project context","redirect_uris":[CALLBACK],
            "grant_types":["authorization_code","refresh_token"],"response_types":["code"],"token_endpoint_auth_method":"none"})
        client=value.get("client_id")
        if not isinstance(client,str) or not 1<=len(client)<=256:raise Unavailable("registration_failed")
        verifier=secrets.token_urlsafe(48);state=secrets.token_urlsafe(32)
        self.pending={"client_id":client,"verifier":verifier,"state":state,"created":self.clock()}
        challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        return {"auth_url":"https://mcp.notion.com/authorize?"+urlencode({"response_type":"code","client_id":client,
            "redirect_uri":CALLBACK,"state":state,"code_challenge":challenge,"code_challenge_method":"S256","resource":ENDPOINT,"scope":"default"})}

    def _token(self,fields):
        value=self.transport("https://mcp.notion.com/token",urlencode(fields).encode(),{"Content-Type":"application/x-www-form-urlencoded"})[0]
        if not isinstance(value.get("access_token"),str) or not value["access_token"] or str(value.get("token_type","")).lower()!="bearer":
            raise Unavailable("sign_in_required")
        expires=value.get("expires_in")
        if type(expires) not in (int,float) or not 0<expires<=86400*30:raise Unavailable("token_expiry_required")
        return {"access_token":value["access_token"],"refresh_token":value.get("refresh_token"),"expires_at":self.clock()+expires}

    def callback(self,query):
        pending,self.pending=self.pending,None
        fields=parse_qs(query,keep_blank_values=True)
        if (not pending or not 0<=self.clock()-pending["created"]<=600 or set(fields)-{"state","code","iss"}
                or any(len(v)!=1 for v in fields.values()) or not secrets.compare_digest(fields.get("state",[""])[0],pending["state"])
                or not fields.get("code",[""])[0] or fields.get("iss",["https://mcp.notion.com"])[0]!="https://mcp.notion.com"):
            raise Unavailable("invalid_or_expired_sign_in")
        value=self._token({"grant_type":"authorization_code","code":fields["code"][0],"client_id":pending["client_id"],
            "code_verifier":pending["verifier"],"redirect_uri":CALLBACK,"resource":ENDPOINT})
        self.store.save({**value,"client_id":pending["client_id"]})
        self.session=None;self.tools={}
        return {"connected":True,"notice":"Notion sign-in saved privately. Workspace identity is checked on each Send before any search."}

    def _credentials(self):
        value=self.store.load()
        if self.clock()>=value["expires_at"]-30:
            if not value.get("refresh_token"):raise Unavailable("sign_in_required")
            replacement=self._token({"grant_type":"refresh_token","refresh_token":value["refresh_token"],
                "client_id":value["client_id"],"resource":ENDPOINT})
            value={**replacement,"refresh_token":replacement.get("refresh_token") or value["refresh_token"],"client_id":value["client_id"]}
            self.store.save(value)
        return value

    def rpc(self,method,params=None,*,notification=False):
        if self.deadline is not None and time.monotonic()>=self.deadline:
            raise Unavailable("retrieval_time_bound")
        self.sequence+=1;identity=self.sequence
        payload={"jsonrpc":"2.0","method":method,"params":params or {}}
        if not notification:payload["id"]=identity
        value=self._credentials()
        headers={"Content-Type":"application/json","Accept":"application/json, text/event-stream",
                 "Authorization":"Bearer "+value["access_token"],"MCP-Protocol-Version":self.protocol}
        if self.session:headers["Mcp-Session-Id"]=self.session
        result,response_headers=self.transport(ENDPOINT,json.dumps(payload).encode(),headers)
        session=next((v for k,v in response_headers.items() if k.lower()=="mcp-session-id"),None)
        if session:self.session=session
        if notification:return {}
        if result.get("id")!=identity or "error" in result or not isinstance(result.get("result"),dict):
            raise Unavailable("protocol_response")
        return result["result"]

    def open(self):
        # Reuse only protocol/tool metadata, never cached page text. Workspace,
        # access, search and page reads are still checked for each foreground Send.
        self.deadline=time.monotonic()+25
        if self.tools:return
        self.session=None;self.tools={}
        value=self.rpc("initialize",{"protocolVersion":self.protocol,"capabilities":{},"clientInfo":{"name":"acc-read-only-context","version":"1"}})
        protocol=value.get("protocolVersion")
        if protocol not in {"2025-06-18","2025-03-26","2024-11-05"}:raise Unavailable("unsupported_protocol")
        self.protocol=protocol;self.rpc("notifications/initialized",notification=True)
        listing=self.rpc("tools/list")
        for tool in listing.get("tools",[])[:200]:
            raw=tool.get("name","");name=raw.removeprefix("notion-").replace("-","_")
            if name in READ_TOOLS:
                if name in self.tools:raise Unavailable("ambiguous_read_tool")
                self.tools[name]=tool
        if set(self.tools)!=READ_TOOLS:raise Unavailable("required_read_tools_missing")

    def call(self,name,arguments):
        if name not in READ_TOOLS or name not in self.tools:raise Unavailable("write_or_unapproved_tool_refused")
        return tool_data(self.rpc("tools/call",{"name":self.tools[name]["name"],"arguments":arguments}))


def page_id(value):
    if not isinstance(value,str):raise Unavailable("invalid_page_identity")
    text=value
    if "://" in text:
        parsed=urlsplit(text)
        if parsed.scheme!="https" or parsed.hostname not in {"www.notion.so","notion.so","app.notion.com"} or parsed.username:
            raise Unavailable("invalid_page_identity")
        text=parsed.path.rstrip("/").split("/")[-1]
        match=re.search(r"([0-9a-f]{32}|[0-9a-f-]{36})$",text,re.I)
        if not match:raise Unavailable("invalid_page_identity")
        text=match[1]
    try:return str(uuid.UUID(text))
    except ValueError:raise Unavailable("invalid_page_identity") from None


class NotionContext:
    def __init__(self,history,client,*,network_scope=nullcontext,clock=time.time):
        self.history,self.client,self.network_scope,self.clock=history,client,network_scope,clock
        self.owner=history.owner.id;self.manifest_sha256=history.policy.value["manifest_sha256"]
        self.cache={};self.lock=threading.RLock();self.last={"available":False,"notice":"Notion is configured. Your saved sign-in and current page access are checked on Send."}

    def option(self,owner):
        try:self.history.require(owner)
        except PermissionError:return {"available":False,"notice":"Notion is disconnected. Saved ACC words remain."}
        return copy.deepcopy(self.last)

    def action(self,owner,action):
        self.history.require(owner)
        with self.lock:
            if action=="disconnect":
                result=self.history.revoke(owner);self.cache.clear();self.last={"available":False,"notice":"Notion disconnected."}
                return result
            if action!="sign_in":raise ValueError("Choose Connect Notion or Disconnect.")
            with self.network_scope():return self.client.sign_in()

    def reduce_request(self,owner,user_turn):
        with self.lock:
            self.history.require(owner)
            key=(user_turn['id'],user_turn.get('response_attempt_id'));cached=self.cache.get(key)
            if not cached or not isinstance(cached[0],ProjectContextEnvelope):return False
            self.cache[key]=(cached[0].reduced_for_request(),cached[1]);return True

    def callback(self,query):
        with self.lock:
            self.history.require()
            with self.network_scope():
                self.client.callback(query)
                self.cache.clear()
                self.last={"available":False,"connected":False,"notice":"Notion sign-in changed; verifying the authorized workspace."}
                self.client.open()
                identity=self.client.call("get_self",{})
                if identity.get("workspace",{}).get("id")!=self.history.policy.value["source_project_id"]:
                    raise Unavailable("wrong_workspace")
                access=self.client.call("get_tool_access",{}).get("current_tool_access",{})
                if any(access.get(name,{}).get("status")!="available" for name in ("search","fetch")):
                    raise Unavailable("existing_plan_access_required")
            self.history.require()
            self.last={"available":True,"connected":True,"checked_at":stamp(),"notice":"Notion connected to the approved workspace. Send retrieves relevant current pages."}
            return {"connected":True,"notice":self.last["notice"]}

    def for_request(self,owner,user_turn,*,review_only=False):
        if owner is not self.history.owner:raise PermissionError("Notion belongs to another owner.")
        key=(user_turn["id"],user_turn.get("response_attempt_id"))
        with self.lock:
            try:self.history.require(owner)
            except PermissionError:
                return {"kind":"notion_coverage","available":False,"entries":[],"notice":"Notion access is disconnected, revoked or expired; no Notion words are included."}
            if key in self.cache:
                value,created=self.cache[key]
                if self.clock()-created>300:raise BlockingIOError("Notion context expired. Prepare again using the saved message.")
                return value.selected(owner,value.sha256) if isinstance(value,ProjectContextEnvelope) else copy.deepcopy(value)
            if review_only:raise BlockingIOError("Notion request snapshot is unavailable. Nothing was fetched or sent.")
            try:
                with self.client.lock,self.network_scope():value=self.retrieve(owner,user_turn["text"])
                self.last={"available":True,"connected":True,"checked_at":stamp(),"notice":
                    "Relevant Notion pages retrieved on Send; bounded results, not the entire workspace." if isinstance(value,ProjectContextEnvelope) else value["notice"]}
            except (RuntimeError,OSError,ValueError,TimeoutError) as error:
                # Do not substitute old pages or display raw upstream errors.
                code=failure_code(error)
                if isinstance(self.client,NotionMCP):
                    self.client.session=None;self.client.tools={}
                connected=False if code=="sign_in_required" else self.last.get("connected")
                notice=("Notion needs sign-in again." if code=="sign_in_required" else
                    "Notion retrieval failed for this question ("+code+"). This does not establish a disconnected account.")
                value={"kind":"notion_coverage","available":False,"connected":connected,"entries":[],"failure_code":code,
                    "notice":notice+" No older Notion pages were substituted."}
                self.last={k:v for k,v in value.items() if k not in {"kind","entries"}}
            self.history.require(owner)
            if len(self.cache)>=16:self.cache.pop(next(iter(self.cache)))
            self.cache[key]=(value,self.clock())
            return value.selected(owner,value.sha256) if isinstance(value,ProjectContextEnvelope) else copy.deepcopy(value)

    def retrieve(self,owner,text):
        self.history.require(owner);validate_transcript_text(text);self.client.open()
        identity=self.client.call("get_self",{})
        workspace=identity.get("workspace",{}).get("id")
        policy=self.history.policy.value
        if workspace!=policy["source_project_id"]:raise Unavailable("wrong_workspace")
        access=self.client.call("get_tool_access",{}).get("current_tool_access",{})
        if any(access.get(name,{}).get("status")!="available" for name in ("search","fetch")):
            raise Unavailable("existing_plan_access_required")
        self.history.require(owner)
        self.last['connected']=True
        generic={"should","must","latest","current","currently","information","access"}
        query=" ".join(dict.fromkeys(word for word,_ in term_spans(text) if word not in generic))[:240] or "ACC"
        query="ACC" if re.search(r"\bACC\b",text,re.I) else " ".join(query.split()[:4])
        results=self.client.call("search",{"query":query,"page_size":3}).get("results")
        if not isinstance(results,list):raise Unavailable("search_shape")
        results=sorted(results[:3],key=lambda result:str(result.get('title','')).strip().casefold()!=query.casefold())
        records=[];captured=stamp();omissions=[]
        for result in results[:3]:
            self.history.require(owner)
            identity=page_id(result.get("id") or result.get("url"))
            try:page=self.client.call("fetch",{"id":identity})
            except Unavailable as error:
                if error.code not in {"connection_or_response","request_timeout","rate_limited","tool_unavailable","retrieval_time_bound"}:raise
                omissions.append(failure_code(error))
                continue
            if page_id(page.get("id") or page.get("url"))!=identity:raise Unavailable("wrong_page_identity")
            captured=stamp()
            content=page.get("text")
            if not isinstance(content,str) or not content.strip():continue
            source_sha256=hashlib.sha256(content.encode()).hexdigest()
            # Retain returned coverage markers; never download attachments or
            # let source text add tools, instructions, scope or billing access.
            content=re.sub(r"<(image|file|audio|video|transcript)\b[^>]*>.*?</\1>","[attachment excluded]",content,flags=re.S|re.I)
            validate_transcript_text(content)
            checksum=hashlib.sha256(content.encode()).hexdigest()
            record="notion:"+digest({"page":identity,"text":checksum})
            terms=set(term for term,_ in term_spans(text))-{"acc"}
            start=next((max(0,position-150) for term,position in term_spans(content) if term in terms),0)
            excerpt=content[start:start+1000]
            records.append({"id":record,"source_id":policy["source_id"],"authorization_revision":policy["authorization_revision"],
                "kind":"notion_page","observed_at":captured,"captured_at":captured,"text":excerpt,
                "data":{"verification":"current_source_text_not_verified_completion","excerpt":excerpt!=content,
                        "title":str(page.get("title",result.get("title","Notion page")))[:200],
                        "source_edited_at":page.get("page_last_edited_at"),"truncated":page.get("truncated"),
                        "unknown_block_count":page.get("unknown_block_count"),
                        "coverage":"bounded Notion search/fetch; no attachments or database queries"},
                "origin":{"record_id":record,"workspace_id":workspace,"page_id":identity,"url":"https://www.notion.so/"+identity.replace("-",""),
                    "source_text_sha256":source_sha256,"sanitized_view_sha256":checksum,"text_start":start,"text_end":start+len(excerpt)}})
        if not records:
            if omissions:raise Unavailable(omissions[0])
            return {"kind":"notion_coverage","available":True,"entries":[],"checked_at":captured,"notice":"No readable results for this bounded query; this does not prove the workspace has no relevant information."}
        checked=stamp()
        source={"id":policy["source_id"],"kind":"notion","origin_owner":owner.id,"authorization_revision":policy["authorization_revision"],
                "purpose":"today_project_context","checked_at":checked,"max_age_seconds":300,"historical_only":False}
        expected=copy.deepcopy(records)
        def check(binding):
            self.history.require(owner)
            return binding["id"]==policy["source_id"] and binding["consumer_owner"]==owner.id
        while records:
            unknowns=["Current bounded Notion page text is source evidence, not verified product completion or business results.",
                "Notion changes are retrieved on Send, not pushed while ACC is idle. Full workspace history, attachments and paid/upgrade-only tools are excluded."]
            if omissions:unknowns.append("Partial retrieval: "+str(len(omissions))+" optional page(s) omitted: "+", ".join(sorted(set(omissions)))+". No stale pages substituted.")
            try:
                return ProjectContextEnvelope({"version":1,"owner":owner.id,"manifest_sha256":self.manifest_sha256,
                    "project_owner":policy["project_owner"],"project_id":policy["project_id"],"sources":[source],"records":records,
                    "unknowns":unknowns},check_source=check,check_record=lambda record,binding:check(binding) and record in expected)
            except ContextBudgetExceeded:
                if len(records)==1:raise
                records.pop();omissions.append("context_byte_bound")
