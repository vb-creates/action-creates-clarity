"""Observed single-attempt version of ACC's fixed Responses HTTPS transport."""
import contextvars
import hashlib
import http.client
import json
import re
import socket
import ssl
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

ACTIVE = contextvars.ContextVar('acc_advisory_send_trace', default=None)
MESSAGES = {
    'blocked_before_dispatch': 'ACC could not dispatch this request. Your words are saved; the attempt will not retry automatically.',
    'dispatch_outcome_unknown': 'The provider request may have been sent, but its outcome is unknown. Do not resend it.',
    'provider_error': 'OpenAI returned an explicit error. Your words are saved; this attempt will not retry.',
    'provider_response_rejected': 'OpenAI returned a response that ACC could not accept. No advice was saved and no retry was made.',
    'provider_succeeded_persistence_failed': 'OpenAI succeeded, but ACC could not confirm saving its reply. Do not resend the request.',
    'response_saved': 'The model reply was saved in this conversation.',
}
ERROR_CODES = {'invalid_api_key', 'insufficient_quota', 'model_not_found', 'rate_limit_exceeded',
    'invalid_request_error', 'server_error', 'authentication_error', 'permission_denied',
    'context_length_exceeded', 'unsupported_parameter', 'invalid_value'}


def safe_id(value, prefix):
    return value if isinstance(value,str) and re.fullmatch(prefix+r'[A-Za-z0-9_-]{1,110}',value) and not re.search(r'sk-|bearer|authorization',value,re.I) else None


def safe_usage(raw):
    if not isinstance(raw,dict):return None
    result={k:v for k,v in raw.items() if k in {'input_tokens','output_tokens','total_tokens'} and type(v) is int and 0<=v<=10_000_000}
    for group,key in (('input_tokens_details','cached_tokens'),('output_tokens_details','reasoning_tokens')):
        value=raw.get(group)
        if isinstance(value,dict) and type(value.get(key)) is int and 0<=value[key]<=10_000_000:
            result[group]={key:value[key]}
    return result or None


def public_report(raw):
    if not isinstance(raw,dict):return None
    outcome=raw.get('outcome')
    if not isinstance(outcome,str) or outcome not in MESSAGES:outcome='dispatch_outcome_unknown'
    stages={'reserved','connect','credential_fence','request_write','response_headers','response_body',
        'response_validation','conversation_save','completed'}
    stage=raw.get('stage')
    result={'version':1,'outcome':outcome,'stage':stage if isinstance(stage,str) and stage in stages else 'reserved',
        'request_write_started':raw.get('request_write_started') is True,'message':MESSAGES[outcome]}
    for key,prefix in (('provider_request_id','req_'),('response_id','resp_'),('client_request_id','acc-')):
        value=safe_id(raw.get(key),prefix)
        if value:result[key]=value
    sha=raw.get('request_sha256')
    if isinstance(sha,str) and re.fullmatch('[0-9a-f]{64}',sha):result['request_sha256']=sha
    for key,limit in (('http_status',599),('errno',100000),('winerror',100000)):
        value=raw.get(key)
        if type(value) is int and 0<=value<=limit:result[key]=value
    if raw.get('provider_status') in ('completed','failed','incomplete','cancelled','queued','in_progress'):
        result['provider_status']=raw['provider_status']
    for key in ('provider_error_code','provider_error_type'):
        value=raw.get(key)
        if isinstance(value,str) and value in ERROR_CODES:result[key]=value
    if raw.get('incomplete_reason') in ('max_output_tokens','content_filter'):result['incomplete_reason']=raw['incomplete_reason']
    usage=safe_usage(raw.get('usage'))
    if usage:result['usage']=usage
    if isinstance(raw.get('response_turn_id'),str) and re.fullmatch('[0-9a-f-]{36}',raw['response_turn_id']):result['response_turn_id']=raw['response_turn_id']
    if raw.get('fixture') is True:result['fixture']=True
    if raw.get('error_kind') in ('tls_verification_failed','dns_failed','timeout','local_refusal','io_error','invalid_response','internal_error'):
        result['error_kind']=raw['error_kind']
    when=raw.get('updated_at')
    if isinstance(when,str) and re.fullmatch(r'\d{4}-\d\d-\d\dT[0-9:.+Z-]{8,32}',when):result['updated_at']=when
    return result


class SendError(RuntimeError):
    def __init__(self,report):
        self.report=public_report(report)
        super().__init__(MESSAGES.get(report.get('outcome'),MESSAGES['dispatch_outcome_unknown']))


class SendTrace:
    def __init__(self,ticket,persist):
        self.persist=persist
        self.value={'version':1,'client_request_id':'acc-'+uuid.uuid4().hex,
            'request_sha256':ticket['request_sha256'],'outcome':'dispatch_outcome_unknown',
            'stage':'reserved','request_write_started':False,'http_status':None,
            'provider_request_id':None,'response_id':None,'provider_status':None,'usage':None}

    def flush(self):
        self.value['updated_at']=datetime.now(timezone.utc).isoformat()
        self.persist(public_report(self.value))

    def stage(self,name):
        self.value['stage']=name;self.flush()

    def provider(self,raw):
        if not isinstance(raw,dict):return
        self.value['response_id']=safe_id(raw.get('id'),'resp_')
        if raw.get('status') in ('completed','failed','incomplete','cancelled','queued','in_progress'):
            self.value['provider_status']=raw['status']
        self.value['usage']=safe_usage(raw.get('usage'))
        error=raw.get('error')
        if isinstance(error,dict):
            for name in ('code','type'):
                if isinstance(error.get(name),str) and error[name] in ERROR_CODES:self.value['provider_error_'+name]=error[name]
        incomplete=raw.get('incomplete_details')
        if isinstance(incomplete,dict) and incomplete.get('reason') in ('max_output_tokens','content_filter'):
            self.value['incomplete_reason']=incomplete['reason']

    def failure(self,exc):
        # Exception messages/arguments may contain prompts or headers: never retain them.
        if (self.value['http_status'] is not None and self.value['http_status']!=200) or self.value['provider_status']=='failed':
            outcome='provider_error'
        elif self.value['stage']=='conversation_save':outcome='provider_succeeded_persistence_failed'
        elif (self.value['provider_status'] is not None or self.value['stage']=='response_validation'
                or self.value['http_status']==200 and isinstance(exc,(ValueError,UnicodeError))):outcome='provider_response_rejected'
        elif self.value['request_write_started']:outcome='dispatch_outcome_unknown'
        else:outcome='blocked_before_dispatch'
        self.value['outcome']=outcome
        if isinstance(exc,ssl.SSLCertVerificationError):kind='tls_verification_failed'
        elif isinstance(exc,socket.gaierror):kind='dns_failed'
        elif isinstance(exc,TimeoutError):kind='timeout'
        elif isinstance(exc,PermissionError) or type(exc).__name__=='Refused':kind='local_refusal'
        elif isinstance(exc,OSError):kind='io_error'
        elif isinstance(exc,(ValueError,TypeError)):kind='invalid_response'
        else:kind='internal_error'
        self.value['error_kind']=kind
        for name in ('errno','winerror'):
            v=getattr(exc,name,None)
            if type(v) is int and 0<=v<=100000:self.value[name]=v
        self.flush()
        return SendError(self.value)

    @contextmanager
    def activate(self):
        token=ACTIVE.set(self)
        try:yield self
        finally:ACTIVE.reset(token)


def one_connection(address,timeout,source_address=None,**unused):
    """Resolve once, prefer IPv4, connect once. Never fallback/retry a socket."""
    if address!=('api.openai.com',443) or source_address is not None:
        raise PermissionError('Only the fixed OpenAI TLS endpoint is permitted.')
    rows=socket.getaddrinfo(*address,0,socket.SOCK_STREAM)
    rows=[r for r in rows if r[0] in (socket.AF_INET,socket.AF_INET6) and r[1]==socket.SOCK_STREAM and r[4][1]==443]
    if not rows:raise OSError('No usable fixed-host address.')
    family,kind,protocol,_,target=next((r for r in rows if r[0]==socket.AF_INET),rows[0])
    con=socket.socket(family,kind,protocol)
    try:
        con.settimeout(timeout);con.connect(target);return con
    except BaseException:
        con.close();raise


def provider_transport(wire,send_fence):
    """Same fixed POST/limits as ACC; no redirects, SDK, proxy or automatic retry."""
    trace=ACTIVE.get()
    if trace is None:raise PermissionError('A consented advisory trace is required.')
    con=None
    try:
        if type(wire) is not bytes or len(wire)>32000 or hashlib.sha256(wire).hexdigest()!=trace.value['request_sha256']:
            raise PermissionError('Transport body does not match the exact reviewed request.')
        trace.stage('connect')
        con=http.client.HTTPSConnection('api.openai.com',443,timeout=60)
        con.auto_open=0  # Never silently reconnect after the sole explicit connect.
        con._create_connection=one_connection
        con.connect()
        trace.stage('credential_fence')
        try:
            with send_fence() as key:
                # The fence holds the allowance lock. Mark memory only here;
                # flush after it exits, never recursively acquire that OS lock.
                trace.value.update(stage='request_write',request_write_started=True)
                con.request('POST','/v1/responses',body=wire,headers={'Content-Type':'application/json',
                    'Authorization':'Bearer '+key,'X-Client-Request-Id':trace.value['client_request_id']})
        finally:trace.flush()
        trace.stage('response_headers')
        response=con.getresponse()
        trace.value['http_status']=response.status
        trace.value['provider_request_id']=safe_id(response.getheader('x-request-id'),'req_')
        trace.stage('response_body')
        raw=response.read(131073)
        if len(raw)>131072:raise ValueError('Bounded response exceeded.')
        try:result=json.loads(raw.decode('utf8'))
        except (ValueError,UnicodeError):
            raise ValueError('Provider body was not bounded JSON.') from None
        trace.provider(result);trace.flush()
        if response.status!=200:raise RuntimeError('Explicit provider error.')
        return result
    except Exception as error:
        try:failure=trace.failure(error)
        except Exception:failure=SendError(trace.value)
        raise failure from None
    finally:
        if con is not None:
            try:con.close()
            except Exception:pass  # Preserve the classified outcome; never reconnect or retry cleanup.
