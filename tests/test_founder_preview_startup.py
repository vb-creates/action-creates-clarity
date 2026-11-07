"""Actual TCP/HTTP initialization on ephemeral loopback, no ACC stores or APIs."""
import json
import socket
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from tools.founder_onboarding.runtime import FounderPreviewServer

ROOT = Path(__file__).resolve().parents[1]
CHILD = r'''
import json,socket,sys,tempfile
from pathlib import Path
from types import SimpleNamespace
from http.server import BaseHTTPRequestHandler
from unittest.mock import Mock,patch
root=Path(sys.argv[1]);sys.path.insert(0,str(root))
from tools.hosted_runtime import bootstrap,BoundedServer
from tools.founder_onboarding import runtime
from tools.founder_onboarding.oauth import Refused

class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass

with bootstrap(),tempfile.TemporaryDirectory(prefix='no-dns-startup-',dir=root/'.test-tmp') as td:
 folder=Path(td)
 egress=None
 if sys.argv[2]=='evaluation':
  from tools.founder_onboarding.real_evaluation import EvaluationEgress
  egress=EvaluationEgress(SimpleNamespace())  # No scope, key, owner DB or allowance.
 dns=[];binds=[]
 def observe(event,args):
  if event in {'socket.gethostbyaddr','socket.gethostbyname','socket.getnameinfo','socket.getaddrinfo'}:dns.append(event)
  if event=='socket.bind':binds.append(args[1])
 sys.addaudithook(observe)
 # Existing guard, configured only for an OS-selected synthetic test port.
 runtime.install_isolation(folder,[],port=0,research_egress=egress)
 if sys.argv[2]!='main':
  try:
   with BoundedServer(('127.0.0.1',0),Handler):
    raise AssertionError('The legacy constructor should hit blocked reverse DNS')
  except Refused:pass
  assert 'socket.gethostbyaddr' in dns
 dns.clear();before=len(binds)
 with runtime.FounderPreviewServer(('127.0.0.1',0),Handler,max_requests=8) as server:
  address=server.socket.getsockname()
  assert address[0]=='127.0.0.1' and address[1] not in {0,8012,8023}
  assert server.server_name=='127.0.0.1' and server.server_port==address[1]
  assert server.server_address==address and not dns
  assert binds[before:]==[('127.0.0.1',0)]
  assert server.daemon_threads is False and server.block_on_close is True
  assert all(server._slots.acquire(blocking=False) for _ in range(8))
  assert not server._slots.acquire(blocking=False)
  for _ in range(8):server._slots.release()
 assert server.socket.fileno()==-1
 for host in ('0.0.0.0','localhost','::1'):
  before=len(binds)
  try:
   with runtime.FounderPreviewServer((host,0),Handler):
    raise AssertionError('A nonliteral-loopback address must not bind')
  except ValueError:pass
  assert len(binds)==before
 assert not dns
 if sys.argv[2]=='main':
  from tools import hosted_runtime
  from tools.founder_onboarding import growth
  original_server=runtime.FounderPreviewServer
  original_isolation=runtime.install_isolation
  created=[]
  def fixture_server(address,handler,*,max_requests):
   # Verify the real runtime still requests its exact live address. Only this
   # synthetic factory maps it to port0; the real constructor/guard run intact.
   assert address==('127.0.0.1',8023) and max_requests==8
   server=original_server(('127.0.0.1',0),handler,max_requests=max_requests)
   assert server.server_port not in {8012,8023}
   server.serve_forever=Mock()  # Initialization only, no request loop.
   created.append(server)
   return server
  def fixture_isolation(path,databases,**kwargs):
   assert path==folder and kwargs=={'research_egress':None}
   return original_isolation(path,databases,port=0,**kwargs)
  with patch.object(sys,'argv',['runtime','--resume',str(folder)]), \
       patch.object(runtime,'private_directory',return_value=folder), \
       patch.object(runtime,'resume_owners',return_value=SimpleNamespace(owners={'founder-test':object()})), \
       patch.object(growth,'Context'),patch.object(growth,'ManualFlow'),patch.object(growth,'JourneyMarketing'), \
       patch.object(runtime,'make_handler',return_value=Handler), \
       patch.object(runtime,'install_isolation',side_effect=fixture_isolation), \
       patch.object(runtime,'FounderPreviewServer',side_effect=fixture_server), \
       patch.object(hosted_runtime,'shutdown_signals'):
   runtime.main()
  assert len(created)==1 and created[0].socket.fileno()==-1
  created[0].serve_forever.assert_called_once_with()
  assert not dns
 # Emit audited events, never execute DNS, external sockets, SQL or key reads.
 events=[('socket.gethostbyaddr',('127.0.0.1',)),
  ('socket.gethostbyname',('example.invalid',)),('socket.getnameinfo',(('127.0.0.1',1),0)),
  ('socket.getaddrinfo',('api.openai.com',443,0,0,0)),
  ('socket.connect',(object(),('203.0.113.1',443))),
  ('socket.bind',(object(),('0.0.0.0',0))),
  ('socket.bind',(object(),('127.0.0.1',12345))),
  ('sqlite3.connect',(str(folder.parent/'outside-synthetic.sqlite3'),)),
  ('open',(str(folder/'synthetic.key'),'r',0))]
 for event,args in events:
  try:sys.audit(event,*args)
  except Refused:pass
  else:raise AssertionError('Restricted event was admitted: '+event)
 print(json.dumps({'mode':sys.argv[2],'actual_initialization':'passed','startup_dns_calls':0,
  'restricted_events_refused':len(events),'main_wiring_tested':sys.argv[2]=='main',
  'real_8023_started':False,'external_requests':0,'credential_reads':0}))
'''


class FounderPreviewStartupTests(unittest.TestCase):
    def child(self,mode):
        result=subprocess.check_output([sys.executable,'-I','-B','-c',CHILD,str(ROOT),mode],cwd=ROOT,text=True)
        report=json.loads(result.splitlines()[-1])
        self.assertEqual(report['actual_initialization'],'passed')
        self.assertEqual(report['startup_dns_calls'],0)
        self.assertEqual(report['restricted_events_refused'],9)
        self.assertFalse(report['real_8023_started'])
        return report

    def test_real_initializer_with_dns_blocked_by_default_isolation(self):
        self.child('plain')

    def test_real_initializer_with_unarmed_real_evaluation_egress(self):
        self.child('evaluation')

    def test_actual_main_initialization_uses_preview_class_with_synthetic_metadata(self):
        self.assertTrue(self.child('main')['main_wiring_tested'])

    def test_bind_error_closes_socket_without_dns_or_retry(self):
        original=socket.socket;created=[]
        def create(*args,**kwargs):
            value=original(*args,**kwargs);created.append(value);return value
        with patch.object(socket,'socket',side_effect=create), \
                patch('socketserver.TCPServer.server_bind',side_effect=OSError('synthetic bind failure')) as bind, \
                patch.object(socket,'getfqdn',side_effect=AssertionError('DNS must not be called')) as dns:
            with self.assertRaisesRegex(OSError,'synthetic bind failure'):
                FounderPreviewServer(('127.0.0.1',0),object)
        bind.assert_called_once();dns.assert_not_called()
        self.assertEqual(len(created),1)
        self.assertEqual(created[0].fileno(),-1)


if __name__=='__main__':unittest.main()
