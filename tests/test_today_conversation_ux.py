"""November 3 presentation slice only. Disposable owners, no model/provider."""
import unittest
from tests import test_today_marketing as fixtures


class ConversationPresentationTests(unittest.TestCase):
    setUp = fixtures.TodayMarketingTests.setUp

    def test_sparse_context_offers_one_honest_step_not_three_generic_slots(self):
        from src.today_marketing import conversation_briefing
        view={'priorities':[{'id':'goal','source':'missing-marketing-objective','text':'Choose a goal.'},
              {'id':'experience','source':'experience','text':'Describe a real experience.'},
              {'id':'reader','source':'reader','text':'Name a reader.'}], 'objective':None,'completed':[]}
        result=conversation_briefing(view)
        self.assertEqual([p['task_id'] for p in result['cards']],['experience'])
        self.assertIn('don’t have enough context',result['intro'])
        self.assertIn('What’s one thing',result['cards'][0]['lead'])
        self.assertIn('If it helps',result['closing'])
        self.assertNotIn('100',str(result))

    def test_returning_cards_are_existing_tasks_and_preserve_exact_completion_contract(self):
        from src.today_marketing import conversation_briefing
        view=self.service.view()
        b=view['briefing']
        self.assertLessEqual(len(b['cards']),3)
        for card in b['cards']:
            original=next(p for p in view['priorities'] if p['id']==card['task_id'])
            self.assertEqual(card['task'],original['text'])
        task=next(p for p in view['priorities'] if p['id']==b['cards'][0]['task_id'])
        saved=self.service.complete({'task_id':task['id'],'task':task['text'],'confirmed':True,'context_sha256':view['context_sha256']})
        self.assertNotIn(task['id'],[p['task_id'] for p in saved['briefing']['cards']])
        self.assertIn(task['text'],saved['briefing']['intro'])
        other={**view,'priorities':[{'id':str(i),'source':s,'text':'Exact '+str(i)} for i,s in enumerate(['missing-marketing-objective','approved-task:one','draft:two'])]}
        selected=conversation_briefing(other)
        self.assertEqual([c['task_id'] for c in selected['cards']],['1','2'])
        self.assertIn('still open',selected['cards'][0]['lead'])
        self.assertNotIn('100',str(selected))
        rich={**view,'objective':{'days':60,'text':'A voluntarily chosen goal'},'priorities':[
            {'id':str(i),'source':source,'text':'Exact grounded task '+str(i)} for i,source in
            enumerate(['approved-task:one','draft:two','objective:three'])]}
        self.assertEqual(len(conversation_briefing(rich)['cards']),3)
        self.assertNotIn('choose what',conversation_briefing(rich)['closing'])
        other_owner=type(self.service)(self.registry.owners['sample-native-two']).view()
        self.assertNotIn(task['id'],[c['task_id'] for c in other_owner['briefing']['cards']])
        self.assertEqual(other_owner['completed'],[])
        self.assertNotIn('You marked this done',other_owner['briefing']['intro'])

    def test_saved_opening_matches_written_briefing_and_does_not_create_another_thread(self):
        before=self.owner.native.list_brain_dump_threads(limit=20)
        result=self.service.start({'start':True})
        b=result['context']['briefing']
        self.assertEqual(result['opening'],'\n\n'.join([b['intro'],*[c['lead']+'\n'+c['task'] for c in b['cards']],b['closing']]))
        self.assertEqual(self.owner.native.list_brain_dump_threads(limit=20)['threads'][0]['id'],result['conversation']['id'])
        again=self.service.start({'start':True})
        self.assertEqual(len(again['conversation']['turns']),len(result['conversation']['turns']))
        self.assertEqual(len(before['threads']),len(self.owner.native.list_brain_dump_threads(limit=20)['threads']))

    def test_new_presentation_still_refuses_paused_opening_without_adding_turn(self):
        result=self.service.start({'start':True});cid=result['conversation']['id']
        self.owner.native.set_brain_dump_paused(cid, True)
        count=len(self.owner.native.get_brain_dump_thread(cid)['turns'])
        with self.assertRaises(BlockingIOError):self.service.start({'start':True})
        self.assertEqual(len(self.owner.native.get_brain_dump_thread(cid)['turns']),count)

    def test_new_assets_and_capability_require_server_feature_and_authorized_owner(self):
        import http.client
        import json
        import threading
        from http.server import ThreadingHTTPServer
        from src.owner_routes import make_owner_handler
        from src.owner_config import digest
        for enabled in (False,True):
            with self.subTest(enabled=enabled):
                server=ThreadingHTTPServer(('127.0.0.1',0),make_owner_handler(self.registry,today_marketing=enabled))
                thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
                def get(path,owner='sample-native',manifest=None):
                    c=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
                    c.request('GET',path,headers={'X-ACC-Storage-Owner':owner,'X-ACC-Ownership-Manifest':manifest or digest(self.registry.manifest)})
                    r=c.getresponse();body=r.read();status=r.status;c.close();return status,body
                try:
                    status,body=get('/api/capabilities');self.assertEqual(status,200)
                    self.assertEqual(json.loads(body)['today_conversation_ux'],int(enabled))
                    status,body=get('/api/capabilities','sample-history');self.assertEqual(json.loads(body)['today_conversation_ux'],0)
                    self.assertEqual(get('/api/capabilities',manifest='0'*64)[0],403)
                    for asset in ('/today-conversation.js','/today-conversation.css'):
                        status,body=get(asset)
                        self.assertEqual(status,200 if enabled else 403)
                        if enabled:self.assertIn(b'today-conversation',body)
                finally:server.shutdown();server.server_close();thread.join()


if __name__=='__main__':unittest.main()
