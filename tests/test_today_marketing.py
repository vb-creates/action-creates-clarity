"""Focused conversation-first milestone, synthetic owners only; no provider calls."""
import json
import tempfile
import unittest
from pathlib import Path
from tools.hosted_runtime import bootstrap

ROOT=Path(__file__).resolve().parent.parent


class TodayMarketingTests(unittest.TestCase):
    def setUp(self):
        guard=bootstrap();guard.__enter__();self.addCleanup(guard.__exit__,None,None,None)
        root=ROOT/'.tmp/marketing-tests';root.mkdir(parents=True,exist_ok=True)
        temp=tempfile.TemporaryDirectory(dir=root);self.assertTrue(Path(temp.name).resolve().is_relative_to(root.resolve()));self.addCleanup(temp.cleanup)
        from tools.sites_synthetic_fixture import create_fixture,close_fixture
        from src.today_marketing import TodayMarketing
        self.registry,self.bridge=create_fixture(temp.name)
        self.addCleanup(close_fixture,self.registry)
        self.owner=self.registry.owners['sample-native'];self.service=TodayMarketing(self.owner)

    def test_three_priorities_no_invented_activity_and_explicit_goal(self):
        view=self.service.view();self.assertEqual(len(view['priorities']),3);self.assertIsNone(view['objective'])
        with self.owner.db.connect() as con:
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES('goal','sample-conversation',1,'user','My 90-day marketing goal is help five independent makers explain their work.','text','2026-11-02T00:00:00Z')")
        view=self.service.view();self.assertEqual(view['objective']['days'],90)
        self.assertIn('five independent',view['objective']['text'])
        self.assertIn('unverified',view['limitations'][0])

    def test_completion_exact_idempotent_owner_specific_and_reopened(self):
        from src.today_marketing import TodayMarketing
        view=self.service.view();task=view['priorities'][0]
        packet={'task_id':task['id'],'task':task['text'],'context_sha256':view['context_sha256'],'confirmed':True}
        with self.assertRaises(ValueError):self.service.complete({**packet,'confirmed':False})
        with self.assertRaises(BlockingIOError):self.service.complete({**packet,'task':'invented'})
        saved=self.service.complete(packet);again=self.service.complete(packet)
        self.assertEqual(saved,again);self.assertEqual(len(saved['completed']),1)
        self.assertTrue(saved['completed'][0]['confirmed_at']);self.assertEqual(saved['completed'][0]['evidence'],'user_reported_completion')
        self.assertNotIn(task['id'],[p['id'] for p in saved['priorities']])
        self.assertEqual(TodayMarketing(self.owner).view()['completed'],saved['completed'])
        self.assertEqual(TodayMarketing(self.registry.owners['sample-native-two']).view()['completed'],[])
        opening=self.service.start({'start':True});self.assertIn(task['text'],opening['opening'])
        self.assertIn('marked this done',opening['opening'])
        repeated=self.service.start({'start':True})
        self.assertEqual(repeated['conversation']['id'],opening['conversation']['id'])
        self.assertEqual(len(repeated['conversation']['turns']),len(opening['conversation']['turns']))
        with self.owner.db.connect(readonly=True) as con:
            receipt=con.execute("SELECT text FROM project_contributions WHERE id=?",(saved['completed'][0]['receipt_id'],)).fetchone()
            self.assertEqual(json.loads(receipt['text'])['task'],task['text'])

    def test_concurrent_stale_completion_and_missing_permission_refused(self):
        from src.today_marketing import TodayMarketing
        view=self.service.view()
        def packet(task):return {'task_id':task['id'],'task':task['text'],'context_sha256':view['context_sha256'],'confirmed':True}
        self.service.complete(packet(view['priorities'][0]))
        with self.assertRaises(BlockingIOError):self.service.complete(packet(view['priorities'][1]))
        with self.assertRaises(PermissionError):TodayMarketing(self.registry.owners['sample-history'])

    def test_new_conversation_keeps_completion_and_business_review_unchanged(self):
        before=self.bridge.store.listing()
        view=self.service.view();p=view['priorities'][0]
        self.service.complete({'task_id':p['id'],'task':p['text'],'confirmed':True,'context_sha256':view['context_sha256']})
        self.owner.native.create_brain_dump_thread({'id':'another-day','title':'Another conversation','date':'2026-11-02'})
        self.assertEqual(len(self.service.view()['completed']),1)
        self.assertEqual(self.bridge.store.listing(),before)

    def test_fresh_process_reads_durable_completion(self):
        import subprocess,sys
        from src.owner_config import digest
        view=self.service.view();task=view['priorities'][0]
        self.service.complete({'task_id':task['id'],'task':task['text'],'confirmed':True,'context_sha256':view['context_sha256']})
        path=self.owner.db.path.parent/'synthetic-owners.json';path.write_text(json.dumps(self.registry.manifest),encoding='utf8')
        code="from tools.hosted_runtime import bootstrap\nwith bootstrap():\n import json,sys\n from src.storage_owners import OwnerRegistry\n from src.today_marketing import TodayMarketing\n r=OwnerRegistry.open_approved(json.load(open(sys.argv[1])))\n print(json.dumps(TodayMarketing(r.owners['sample-native']).view()['completed']))\n r.owners['sample-history'].db._readonly_pin.close()"
        result=subprocess.run([sys.executable,'-c',code,str(path)],cwd=ROOT,text=True,capture_output=True,check=True,timeout=20)
        self.assertEqual(json.loads(result.stdout)[0]['task'],task['text'])

    def test_actual_owner_http_routes_are_gated_and_owner_bound(self):
        import http.client,threading
        from http.server import ThreadingHTTPServer
        from src.owner_routes import make_owner_handler
        from src.owner_config import digest
        server=ThreadingHTTPServer(('127.0.0.1',0),make_owner_handler(self.registry))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        def call(path,owner='sample-native',data=None,origin=None):
            headers={'Content-Type':'application/json','X-ACC-Storage-Owner':owner,'X-ACC-Ownership-Manifest':digest(self.registry.manifest)}
            if origin:headers['Origin']=origin
            c=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
            c.request('POST' if data else 'GET',path,body=json.dumps(data) if data else None,headers=headers)
            response=c.getresponse();status=response.status;body=json.loads(response.read());c.close();return status,body
        self.assertEqual(call('/api/today/marketing')[0],403)
        server.RequestHandlerClass=make_owner_handler(self.registry,today_marketing=True)
        status,view=call('/api/today/marketing');self.assertEqual(status,200)
        p=view['priorities'][0];data={'task_id':p['id'],'task':p['text'],'confirmed':True,'context_sha256':view['context_sha256']}
        self.assertEqual(call('/api/today/marketing/complete',data=data,origin='https://wrong.invalid')[0],403)
        self.assertEqual(call('/api/today/marketing/complete','sample-native-two',data)[0],409)
        status,saved=call('/api/today/marketing/complete',data=data);self.assertEqual(status,200)
        self.assertEqual(saved['completed'][0]['task'],p['text'])

    def test_next_real_request_snapshot_contains_completion_without_provider_access(self):
        from types import SimpleNamespace
        from src.native_ai import NativeAI
        view=self.service.view();p=view['priorities'][0]
        self.service.complete({'task_id':p['id'],'task':p['text'],'confirmed':True,'context_sha256':view['context_sha256']})
        self.owner.native.start_conversation_turn('sample-conversation','What should I work on next?','text')
        # Exercise the real snapshot builder; provider/ledger entry points are
        # intentionally absent so this check cannot send or spend an attempt.
        ai=NativeAI.__new__(NativeAI)
        ai.require_owner=lambda owner:None
        ai.policy=SimpleNamespace(value={'remember_native_history':True,'max_request_bytes':40000},active=lambda:None)
        ai.today_marketing=True
        for name in ('project_history','codex_history','notion_context','workspace_context','project_evidence'):setattr(ai,name,None)
        ai.request_payload=lambda exposure:exposure
        _,context,wire=ai.snapshot(self.owner,'sample-conversation')
        self.assertEqual(context['today_marketing']['completed'][0]['task'],p['text'])
        self.assertIn(b'user_reported_completion',wire)
        ai.policy.value['remember_native_history']=False
        with self.assertRaises(PermissionError):ai.snapshot(self.owner,'sample-conversation')
