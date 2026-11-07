"""Synthetic images/consent/native persistence; no providers or real user data."""
import base64, copy, hashlib, unittest
from pathlib import Path
from src.chat_images import validate_images, saved_images
from src.codex_plan_runtime import partial_reply, CodexPlanRuntime
from src.subscription_ai import SubscriptionAI, SubscriptionPolicy
from src.native_ai import AllowanceLedger
import test_subscription_ai as fixtures

PNG=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=")
def image(raw=PNG):return {"name":"Screenshot.png","data_url":"data:image/png;base64,"+base64.b64encode(raw).decode()}

class ChatImagesTests(unittest.TestCase):
    def fixture(self, grant=True):
        f=fixtures.SubscriptionTests();f.setUp();self.addCleanup(f.doCleanups)
        if grant:
            value={**f.value,"version":4,"experience":"daily","remember_native_history":True,"allow_image_attachments":True,"ledger":str(f.folder/'images.json')}
            f.policy=SubscriptionPolicy(value);AllowanceLedger.create(f.policy);f.ledger=AllowanceLedger(f.policy)
            f.runtime=CodexPlanRuntime(f.policy,rpc_factory=f.factory);f.service=SubscriptionAI(f.policy,f.ledger,f.runtime)
        return f

    def test_reject_external_paths_urls_types_oversized_and_forged_images(self):
        for url in ['https://example.test/image.png','file:///private.png','data:image/svg+xml;base64,AAAA','data:image/png;base64,AAAA']:
            with self.assertRaises(ValueError):validate_images([{'name':'x','data_url':url}])
        with self.assertRaises(ValueError):validate_images([image()]*4)
        with self.assertRaises(ValueError):validate_images([image(b'x'*140000)])
        self.assertEqual(validate_images([image()]),[image()])

    def test_no_image_permission_means_no_saved_turn_no_inference(self):
        f=self.fixture(False);f.connect()
        with self.assertRaises(PermissionError):f.prepare(images=[image()])
        self.assertEqual(f.owner.native.get_conversation('one')['turns'],[])
        self.assertNotIn('turn/start',[m for m,_ in f.runtime.rpc.calls])

    def test_images_saved_before_inference_and_bound_to_exact_request(self):
        f=self.fixture();rpc=f.connect();preview=f.prepare(images=[image()])
        self.assertEqual(saved_images(preview['conversation']['turns'][0]),[image()])
        self.assertEqual(preview['conversation']['turns'][0]['text'],'My exact business words.')
        self.assertNotIn('turn/start',[m for m,_ in rpc.calls])
        self.assertEqual(preview['request_json'],f.service.preview(f.owner,preview['ticket'])['request_json'])
        result=f.send(preview)
        params=next(p for m,p in rpc.calls if m=='turn/start')
        self.assertEqual(params['input'][1],{'type':'image','url':image()['data_url']})
        self.assertNotIn(image()['data_url'],params['input'][0]['text'])
        self.assertEqual(saved_images(result['conversation']['turns'][0]),[image()])
        self.assertEqual(f.service.status(f.owner)['remaining'],9)

    def test_old_words_and_images_survive_failure_and_explicit_retry(self):
        f=self.fixture();rpc=f.connect();preview=f.prepare(images=[image()]);rpc.status='failed'
        with self.assertRaises(RuntimeError):f.send(preview)
        saved=f.owner.native.get_conversation('one');self.assertEqual(saved_images(saved['turns'][0]),[image()])
        f.connect()
        retry=f.service.prepare(f.owner,'one',{'client_request_id':'again','retry':True})
        self.assertIn(image()['data_url'],retry['request_json'])
        self.assertEqual(len(retry['conversation']['turns']),1)

    def test_partial_reply_exposes_no_reasoning_or_schema_fields(self):
        self.assertEqual(partial_reply('{"reply":"Hello'), 'Hello')
        self.assertEqual(partial_reply('{"reply":"line\\nnext'), 'line\nnext')
        self.assertEqual(partial_reply('{"reply":"done","insight_proposal":{"private":"x"}}'),'done')
        self.assertEqual(partial_reply('{"reasoning":"secret","reply":"hello"}'),'')
        self.assertEqual(partial_reply('untrusted malformed output'),'')
        self.assertEqual(partial_reply('{"follow_up_question":null,"insight_proposal":null,"reply":"Hello'), 'Hello')

    def test_progress_is_only_visible_for_same_owner_active_ticket_and_cid(self):
        import time
        f=self.fixture();f.connect();preview=f.prepare()
        f.runtime.progress={'conversation_id':'one','request_sha256':preview['ticket']['request_sha256'],'text':'Preview','started':time.monotonic()}
        self.assertIsNone(f.service.status(f.owner,'one')['reply_progress'])
        with f.ledger.locked() as state:state['tickets']['request']['status']='sent';state['tickets']['request']['spent']=True
        self.assertEqual(f.service.status(f.owner,'one')['reply_progress']['text'],'Preview')
        self.assertIsNone(f.service.status(f.owner)['reply_progress'])
        with f.ledger.locked() as state:state['revoked']=True
        self.assertIsNone(f.service.status(f.owner,'one')['reply_progress'])

    def test_actual_delta_preview_arrives_before_completion_and_clears(self):
        f=self.fixture();rpc=f.connect();preview=f.prepare();observed=[]
        rpc.injected={"method":"item/agentMessage/delta","params":{"threadId":"thread","turnId":"turn","itemId":"message","delta":'{"follow_up_question":null,"insight_proposal":null,"reply":"Live'}}
        original=rpc.receive
        def receive(timeout=20):
            if f.runtime.progress and f.runtime.progress['text']:observed.append(f.runtime.progress['text'])
            return original(timeout)
        rpc.receive=receive
        f.send(preview)
        self.assertIn('Live',observed)
        self.assertIsNone(f.runtime.progress)
