"""Offline Send integration: real HTTP serialization, fake DNS/TLS/sockets only."""
import copy
import hashlib
import http.client
import io
import json
import socket
import sqlite3
import ssl
import subprocess
import sys
import unittest
from contextlib import ExitStack,contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock,patch

from tests import test_real_advisory_evaluation as fixtures
from tools.founder_onboarding import advisory_transport as transport
from tools.founder_onboarding.evaluation_ui import native_evaluation_script

ROOT=Path(__file__).resolve().parents[1]
SECRET='sk-SYNTHETIC-SECRET-NOT-A-REAL-CREDENTIAL'
PRIVATE='PRIVATE_SYNTHETIC_PROMPT_MUST_NOT_APPEAR_IN_ERRORS'


class FakeNetwork:
    def __init__(self,egress,payload,status=200,fail=None,audited=False):
        self.egress,self.payload,self.status,self.fail,self.audited=egress,payload,status,fail,audited
        self.targets=[];self.writes=[];self.sockets=[]

    def __enter__(self):
        self.stack=ExitStack()
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        assert context.check_hostname and context.verify_mode==ssl.CERT_REQUIRED
        self.stack.enter_context(patch.object(context,'wrap_socket',side_effect=self.tls))
        self.stack.enter_context(patch.object(http.client,'_create_https_context',return_value=context))
        self.stack.enter_context(patch.object(socket,'getaddrinfo',side_effect=self.resolve))
        self.stack.enter_context(patch.object(socket,'socket',side_effect=self.socket))
        return self

    def __exit__(self,*args):return self.stack.__exit__(*args)
    def tls(self,sock,*,server_hostname):
        assert server_hostname=='api.openai.com'
        return sock
    def resolve(self,host,port,*args,**kwargs):
        rows=[(socket.AF_INET6,socket.SOCK_STREAM,6,'',('2001:db8::1',443,0,0)),
            (socket.AF_INET,socket.SOCK_STREAM,6,'',('203.0.113.1',443))]
        if self.audited:sys.audit('socket.getaddrinfo',host,port,0,socket.SOCK_STREAM,0)
        else:
            if not self.egress.permits_dns(host,port):raise PermissionError('Denied synthetic DNS')
            self.egress.resolved(rows)
        return rows
    def socket(self,family,kind,protocol):
        network=self
        class Socket:
            def settimeout(self,value):assert value==60
            def setsockopt(self,*args):pass
            def connect(self,address):
                network.targets.append(address)
                if network.audited:sys.audit('socket.connect',self,address)
                elif not network.egress.permits_connect(address):raise PermissionError('Denied second synthetic connection')
                if network.fail=='connect' or (network.fail=='ipv6' and len(address)==4):raise OSError(10061,PRIVATE+SECRET)
            def sendall(self,data):
                network.writes.append(bytes(data))
                if network.fail=='write':raise ConnectionError(PRIVATE+SECRET)
            def makefile(self,*args):
                if network.fail=='read':
                    class TimeoutStream(io.BytesIO):
                        def readline(self,*args):raise TimeoutError(PRIVATE+SECRET)
                    return TimeoutStream()
                raw=json.dumps(network.payload).encode()
                return io.BytesIO(('HTTP/1.1 '+str(network.status)+' Test\r\nContent-Length: '+str(len(raw))+
                    '\r\nx-request-id: req_synthetic123\r\nConnection: close\r\n\r\n').encode()+raw)
            def close(self):self.closed=True
        result=Socket();self.sockets.append(result);return result


class AdvisorySendTests(unittest.TestCase):
    def setUp(self):
        self.f=fixtures.RealAdvisoryTests('runTest');self.addCleanup(self.f.doCleanups);self.f.setUp()
        self.ai=self.f.ai;self.owner=self.f.owner;self.cid=self.f.cid
        self.ai.transport=transport.provider_transport
        self.ai.key_reader=Mock(return_value=SECRET)  # No credential file is read, even synthetic.
        approaches=json.loads(json.loads(self.f.wire)['input'][1]['content'])['research_approaches']
        answer={'reply':'Choose one concrete artifact from your confirmed direction, then review what you learn.',
            'follow_up_question':None,'insight_proposal':None,'business_action':None,'used_approaches':[approaches[0]['ref']]}
        self.payload={'id':'resp_synthetic123','model':'gpt-6.1-sol','status':'completed',
            'usage':{'input_tokens':100,'output_tokens':40,'total_tokens':140,'output_tokens_details':{'reasoning_tokens':10}},
            'output':[{'type':'message','content':[{'type':'output_text','text':json.dumps(answer)}]}]}
        self.before=self.owner.native.get_brain_dump_thread(self.cid)

    def send(self):return self.f.send()
    def ticket(self):
        with self.f.ledger.locked() as state:return copy.deepcopy(state['tickets'][self.f.record['ticket']['id']])
    def check_failure(self,network,outcome):
        with network,self.assertRaises(transport.SendError) as failed:self.send()
        item=self.ticket();self.assertTrue(item['spent']);self.assertEqual(item['status'],'failed')
        self.assertEqual(item['send_report']['outcome'],outcome)
        self.assertNotIn(SECRET,json.dumps(item));self.assertNotIn(PRIVATE,json.dumps(item))
        self.assertNotIn(SECRET,str(failed.exception));self.assertNotIn(PRIVATE,str(failed.exception))
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],self.before['turns'])
        with self.assertRaises(BlockingIOError):self.send()
        return item['send_report']

    def handler(self):
        Handler=fixtures.make_handler(self.f.registry,self.f.flow,journey=self.f.journey,conversation_ai=self.ai)
        cookie=''
        def request(path,body=None):
            nonlocal cookie
            data=json.dumps(body).encode() if body is not None else b''
            headers={'Host':'127.0.0.1:8023','Connection':'close','Origin':'http://127.0.0.1:8023',
                'X-ACC-Storage-Owner':self.owner.id,'X-ACC-Ownership-Manifest':self.f.registry.catalog()['manifest_sha256']}
            if cookie:headers['Cookie']=cookie
            if body is not None:headers.update({'Content-Type':'application/json','Content-Length':str(len(data))})
            raw=(('POST' if body is not None else 'GET')+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in headers.items())+'\r\n').encode()+data
            class Connection:
                def __init__(self):self.input,self.output=io.BytesIO(raw),bytearray()
                def makefile(self,*args):return self.input
                def sendall(self,value):self.output.extend(value)
            con=Connection();Handler(con,('127.0.0.1',1),SimpleNamespace(server_address=('127.0.0.1',8023)))
            output=bytes(con.output)
            if path=='/onboarding':cookie=next(l.decode().split(': ',1)[1].split(';')[0] for l in output.split(b'\r\n') if l.startswith(b'Set-Cookie:'))
            return int(output.split(b' ',2)[1]),output.split(b'\r\n\r\n',1)[1]
        self.assertEqual(request('/onboarding')[0],200)
        return request

    def test_actual_send_route_serializes_exact_body_saves_reply_and_displays_same_conversation(self):
        request=self.handler();base='/api/brain-dump/threads/'+self.cid+'/ai'
        status,body=request(base);self.assertEqual(status,200)
        self.assertEqual(json.loads(body)['preview']['request_json'].encode(),self.f.wire)
        value={'ticket_id':self.f.record['ticket']['id'],'request_sha256':fixtures.real.REQUEST_SHA256,'consent':False}
        with FakeNetwork(self.f.egress,self.payload) as network:
            self.assertEqual(request(base+'/send',value)[0],403)
            self.assertEqual(network.targets,[]);self.ai.key_reader.assert_not_called()
            value['consent']=True;status,body=request(base+'/send',value)
            self.assertEqual(status,200);result=json.loads(body)
            packet=b''.join(network.writes);header,wire=packet.split(b'\r\n\r\n',1)
            self.assertTrue(header.startswith(b'POST /v1/responses HTTP/1.1\r\n'))
            self.assertIn(b'Host: api.openai.com',header);self.assertIn(b'X-Client-Request-Id: acc-',header)
            self.assertEqual(wire,self.f.wire);self.assertEqual(network.targets,[('203.0.113.1',443)])
            self.assertEqual(request(base+'/send',value)[0],409)
        self.assertEqual(result['conversation']['id'],self.cid)
        self.assertEqual(len(result['conversation']['turns']),len(self.before['turns'])+1)
        self.assertEqual([t for t in result['conversation']['turns'] if t['speaker']=='user'],[t for t in self.before['turns'] if t['speaker']=='user'])
        self.assertEqual(result['conversation']['turns'][-1]['text'],'Choose one concrete artifact from your confirmed direction, then review what you learn.')
        report=self.ticket()['send_report'];self.assertEqual(report['outcome'],'response_saved')
        self.assertEqual(report['http_status'],200);self.assertEqual(report['usage']['total_tokens'],140)
        self.assertEqual(report['provider_request_id'],'req_synthetic123');self.assertEqual(report['response_id'],'resp_synthetic123')
        status,body=request(base);self.assertEqual(status,200)
        self.assertEqual(json.loads(body)['status']['last_attempt']['outcome'],'response_saved')
        self.assertEqual(self.f.journey.view()['completed'],[])

    def test_original_dual_stack_fallback_conflicts_with_one_connect_guard_and_fixed_path_does_not_retry(self):
        with FakeNetwork(self.f.egress,self.payload,fail='ipv6') as network:
            with self.f.egress.scope(),self.assertRaises(PermissionError):socket.create_connection(('api.openai.com',443),60)
            self.assertEqual(len(network.targets),2)
            network.targets.clear()
            with self.f.egress.scope():con=transport.one_connection(('api.openai.com',443),60);con.close()
            self.assertEqual(network.targets,[('203.0.113.1',443)])

    def test_connect_failure_is_local_before_dispatch_with_no_key_read_or_fallback(self):
        network=FakeNetwork(self.f.egress,self.payload,fail='connect')
        report=self.check_failure(network,'blocked_before_dispatch')
        self.assertFalse(report['request_write_started']);self.ai.key_reader.assert_not_called()
        self.assertEqual(len(network.targets),1);self.assertEqual(network.writes,[])

    def test_credential_fence_refusal_is_before_dispatch_and_sanitized(self):
        self.ai.key_reader.side_effect=PermissionError(PRIVATE+SECRET)
        network=FakeNetwork(self.f.egress,self.payload)
        report=self.check_failure(network,'blocked_before_dispatch')
        self.assertEqual(report['stage'],'credential_fence');self.assertEqual(network.writes,[])

    def test_write_failure_is_outcome_unknown_and_never_retried(self):
        report=self.check_failure(FakeNetwork(self.f.egress,self.payload,fail='write'),'dispatch_outcome_unknown')
        self.assertTrue(report['request_write_started']);self.assertNotIn('http_status',report)

    def test_response_timeout_remains_unknown_and_does_not_create_offline_reply(self):
        report=self.check_failure(FakeNetwork(self.f.egress,self.payload,fail='read'),'dispatch_outcome_unknown')
        self.assertTrue(report['request_write_started']);self.assertEqual(report['error_kind'],'timeout')

    def test_tls_certificate_refusal_occurs_before_key_and_dispatch(self):
        with patch.object(FakeNetwork,'tls',side_effect=ssl.SSLCertVerificationError(1,PRIVATE+SECRET)):
            report=self.check_failure(FakeNetwork(self.f.egress,self.payload),'blocked_before_dispatch')
        self.assertEqual(report['error_kind'],'tls_verification_failed');self.ai.key_reader.assert_not_called()

    def test_explicit_provider_authentication_error_preserves_status_id_without_body(self):
        error={'error':{'type':'invalid_request_error','code':'invalid_api_key','message':PRIVATE+SECRET}}
        report=self.check_failure(FakeNetwork(self.f.egress,error,status=401),'provider_error')
        self.assertEqual(report['http_status'],401);self.assertEqual(report['provider_error_code'],'invalid_api_key')
        self.assertEqual(report['provider_request_id'],'req_synthetic123')

    def test_explicit_rate_limit_error_is_returned_safely_by_send_route(self):
        request=self.handler();base='/api/brain-dump/threads/'+self.cid+'/ai'
        with FakeNetwork(self.f.egress,{'error':{'code':'rate_limit_exceeded','message':PRIVATE+SECRET}},status=429):
            status,body=request(base+'/send',{'ticket_id':self.f.record['ticket']['id'],'request_sha256':fixtures.real.REQUEST_SHA256,'consent':True})
        self.assertEqual(status,503);self.assertNotIn(SECRET,body.decode());self.assertNotIn(PRIVATE,body.decode())
        status,body=request(base);report=json.loads(body)['status']['last_attempt']
        self.assertEqual(report['http_status'],429);self.assertEqual(report['outcome'],'provider_error')

    def test_completed_provider_response_but_sqlite_failure_keeps_usage_and_user_turn(self):
        with patch.object(self.owner.native,'save_conversation_assistant_turn',side_effect=sqlite3.OperationalError(PRIVATE+SECRET)):
            report=self.check_failure(FakeNetwork(self.f.egress,self.payload),'provider_succeeded_persistence_failed')
        self.assertEqual(report['usage']['input_tokens'],100);self.assertEqual(report['provider_status'],'completed')

    def test_committed_reply_followed_by_readback_error_is_recovered_without_second_insert(self):
        original=self.owner.native.save_conversation_assistant_turn
        def committed(*args,**kwargs):original(*args,**kwargs);raise RuntimeError(PRIVATE+SECRET)
        with FakeNetwork(self.f.egress,self.payload) as network,patch.object(self.owner.native,'save_conversation_assistant_turn',side_effect=committed) as save:
            result=self.send()
        self.assertEqual(result['mode'],'ai');save.assert_called_once()
        self.assertEqual(len(network.targets),1)
        self.assertEqual(len(result['conversation']['turns']),len(self.before['turns'])+1)
        self.assertEqual(self.ticket()['send_report']['outcome'],'response_saved')
        with self.assertRaises(BlockingIOError):self.send()

    def test_incomplete_output_keeps_provider_usage_and_never_saves_partial_advice(self):
        self.payload.update(status='incomplete',incomplete_details={'reason':'max_output_tokens'})
        report=self.check_failure(FakeNetwork(self.f.egress,self.payload),'provider_response_rejected')
        self.assertEqual(report['incomplete_reason'],'max_output_tokens');self.assertEqual(report['usage']['output_tokens'],40)

    def test_owner_and_changed_context_checks_precede_transport_and_preserve_allowance(self):
        with self.assertRaises(PermissionError):self.ai.send(self.f.registry.owners['preview-native-two'],self.cid,{'consent':True})
        self.f.journey.note({'text':'Synthetic correction','kind':'decision','request_id':'change'})
        with FakeNetwork(self.f.egress,self.payload) as network,self.assertRaises((PermissionError,BlockingIOError)):self.send()
        self.assertEqual(network.targets,[]);self.assertFalse(self.ticket()['spent']);self.ai.key_reader.assert_not_called()


class GuardAndUITests(unittest.TestCase):
    def test_full_mock_http_transport_runs_under_actual_process_audit_and_no_os_egress(self):
        code=r'''
import sys,json,tempfile,hashlib
from pathlib import Path
from types import SimpleNamespace
from contextlib import contextmanager
root=Path(sys.argv[1]);sys.path.insert(0,str(root))
from tools.hosted_runtime import bootstrap
with bootstrap(),tempfile.TemporaryDirectory(dir=root/'.test-tmp') as td:
 from tests.test_advisory_send_path import FakeNetwork
 from tools.founder_onboarding.real_evaluation import EvaluationEgress
 from tools.founder_onboarding.runtime import install_isolation
 from tools.founder_onboarding.advisory_transport import SendTrace,provider_transport
 egress=EvaluationEgress(SimpleNamespace(bindings=lambda:None,active=lambda:None))
 reports=[];wire=b'{}';trace=SendTrace({'request_sha256':hashlib.sha256(wire).hexdigest()},reports.append)
 @contextmanager
 def fence():yield 'sk-SYNTHETIC-NO-FILE'
 with FakeNetwork(egress,{'id':'resp_test','status':'completed','usage':{'input_tokens':1,'output_tokens':1}},audited=True) as network:
  install_isolation(Path(td),[],research_egress=egress)
  for event,args in [('socket.getaddrinfo',('other.invalid',443,0,0,0)),('socket.getaddrinfo',('api.openai.com',80,0,0,0)),('socket.connect',(None,('203.0.113.254',443)))]:
   with egress.scope():
    try:sys.audit(event,*args)
    except RuntimeError:pass
    else:raise AssertionError('Wrong host, port or unpinned address admitted')
  with trace.activate(),egress.scope():result=provider_transport(wire,fence)
  assert len(network.targets)==1 and result['status']=='completed'
  for event,args in [('socket.getaddrinfo',('api.openai.com',443,0,0,0)),('socket.connect',(None,('203.0.113.1',443))),('open',(str(Path(td)/'synthetic.key'),'r',0))]:
   try:sys.audit(event,*args)
   except RuntimeError:pass
   else:raise AssertionError('Unconsented event admitted')
 print('real HTTP serializer and actual audit passed; no OS egress or credential access')
'''
        output=subprocess.check_output([sys.executable,'-I','-B','-c',code,str(ROOT)],cwd=ROOT,text=True)
        self.assertIn('actual audit passed',output)

    def test_existing_submit_function_blocks_implicit_local_fallback_and_send_still_requires_checkbox(self):
        source=native_evaluation_script((ROOT/'src/static/native-brain-dump.js').read_text(encoding='utf8'))
        code=r'''
const fs=require('fs'),vm=require('vm');const source=fs.readFileSync(0,'utf8');
const submit=source.slice(source.indexOf('async function submitMessage(retry=false) {'),source.indexOf('    async function resumeAI()'));
const send=source.slice(source.indexOf('async function sendAI(fromSend=false) {'),source.indexOf('    async function submitMessage'));
const sandbox={ai:{billing:'research_api_evaluation',available:false,last_attempt:{message:'One attempt failed.'}},
 view:{status:'response_failed'},draft:'Synthetic unsent draft',q:()=>({value:'Synthetic unsent draft',checked:false}),
 request:async()=>{throw new Error('Must not post a local or provider message')},dailyMode:()=>false,
 aiPreview:{ticket:{id:'one',request_sha256:'hash'}},Error};
vm.createContext(sandbox);vm.runInContext(submit+'\n'+send+'\nthis.submit=submitMessage;this.send=sendAI;',sandbox);
(async()=>{for(const action of [()=>sandbox.submit(true),()=>sandbox.submit(false),()=>sandbox.send()]){
 let refused=false;try{await action()}catch(e){refused=true}if(!refused)throw new Error('Unexpected submission');}
 if(sandbox.draft!=='Synthetic unsent draft')throw new Error('Draft changed');console.log('normal Send/retry and missing consent refused; draft kept');})();
'''
        output=subprocess.check_output(['node','-e',code],input=source.encode(),cwd=ROOT)
        self.assertIn(b'draft kept',output)
        with self.assertRaises(RuntimeError):native_evaluation_script('unreviewed source')


if __name__=='__main__':unittest.main()
