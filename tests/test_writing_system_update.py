"""Only November7 writing changes. Disposable owners, mocked provider, no live reads."""
import copy
import hashlib
import json
import io
import unittest
from datetime import timedelta
from unittest.mock import patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from src.owner_config import digest
    from src.posts import WritingStore
    from tools.founder_onboarding import daily_marketing as daily
    from tools.founder_onboarding.intelligence import Intelligence, MAPPING, read_catalog, verified
    from tools.founder_onboarding.intelligence_sync import NotionSync, SyncScope, RevisionCache, now, page_id
    from tools.founder_onboarding.writing_system import WritingSystem, validate_reply
    from tools.founder_onboarding.growth import Context
from tests import test_daily_marketing as fixture


class WritingUpdateTests(unittest.TestCase):
    cleanup = fixture.DailyMarketingTests.cleanup
    prepare = fixture.DailyMarketingTests.prepare
    send = fixture.DailyMarketingTests.send
    send_data = fixture.DailyMarketingTests.send_data
    handoff = fixture.DailyMarketingTests.handoff

    def setUp(self):
        fixture.DailyMarketingTests.setUp(self)
        self.mapping = json.loads(MAPPING.read_text(encoding='utf8'))
        self.scope = {'version': 1, 'id': 'synthetic-exact-pages', 'revision': 1, 'enabled': True,
            'owner': self.owner.id, 'workspace_id': '11111111-1111-4111-8111-111111111111',
            'expires_at': (now() + timedelta(hours=1)).isoformat(), 'discover_records': True,
            'max_age_seconds': 300, 'max_page_bytes': 524288,
            'pages': [{'id': page_id(e['authority']['url']), 'kind': 'method_cards'}
                for e in self.mapping['applications'][:1]] +
                [{'id': page_id(self.mapping['applications'][0]['approval_authority']['url']), 'kind': 'product_decision'}]}
        cache = RevisionCache(self.owner.id)
        sources = {}
        for entry in self.mapping['decisions'] + self.mapping['applications']:
            for a in [entry['authority']] + ([entry['approval_authority']] if entry.get('approval_authority') else []):
                identity = page_id(a['url'])
                sources[identity] = {'page_id': identity, 'source_revision': a['source_revision'],
                    'sha256': a['source_sha256'], 'checked_at': now().isoformat(), 'status': 'fresh', 'records': [], 'changed_since_previous': False}
        cache.publish({**cache.read(), 'scope_sha256': digest(self.scope), 'sources': sources,
            'state': 'fresh', 'last_success_at': now().isoformat()}, 0)
        self.sync = NotionSync(self.owner.id, scope=SyncScope(self.scope, approved_sha256=digest(self.scope)), cache=cache)
        self.ai.intelligence = Intelligence(self.owner, source_context=self.sources, sync=self.sync)
        self.ai.writing = WritingSystem(self.owner, self.ai.intelligence, day=lambda: '2026-11-07')
        self.answer('A source-grounded synthetic advisory reply.')

    def answer(self, text, *, step='none', options=None):
        fixture.DailyMarketingTests.answer(self, text)
        response = json.loads(self.payload['output'][0]['content'][0]['text'])
        response.update(writing_step=step, topic_options=options or [])
        self.payload['output'][0]['content'][0]['text'] = json.dumps(response)

    def choose_command(self, **changes):
        state = self.ai.writing.state(self.owner, self.cid)
        return {'conversation_id': self.cid, 'assistant_turn_id': None, 'option_id': None,
            'own_topic': 'My actual observation about making a design decision', 'slot_id': '1',
            'date': state['date'], 'selection_sha256': state['selection_sha256'], 'confirmed': True,
            'optional_material_confirmed': False, 'request_id': 'choice-1', **changes}

    def test_six_method_wording_evidence_and_original_approval_history_preserved(self):
        old = json.loads(MAPPING.with_name('approved-applications-2026-11-06.json').read_text(encoding='utf8'))
        self.assertEqual(len(self.mapping['applications']), 6)
        for prior, current in zip(old['applications'], self.mapping['applications']):
            for key in ('id', 'text', 'owners', 'scope', 'approval_scope', 'rights', 'limitations', 'method_id', 'card_sha256', 'source_ids'):
                self.assertEqual(prior[key], current[key], key)
            verified(current, 'binding_sha256')
            self.assertEqual(current['approval_history'][0]['binding_sha256'], prior['binding_sha256'])
            for a in (current['authority'], current['approval_authority']):
                self.assertEqual(a['kind'], 'notion_live_exact_page')
                self.assertTrue(self.sync.permits(self.owner.id, a))
        self.assertTrue(all(m['review_status'] == 'research_pending' and not m['production_eligible'] for m in read_catalog()['methods']))

    def test_calendar_has_35_base_14_optional_and_exact_long_newsletter_placement(self):
        cal = self.mapping['calendar']; verified(cal, 'calendar_sha256')
        self.assertEqual(len(cal['categories']), 8)
        slots = [s for day in cal['days'].values() for s in day]
        self.assertEqual(sum(not s['optional'] for s in slots), 35)
        self.assertEqual(sum(s['optional'] for s in slots), 14)
        self.assertEqual([(day, s['id']) for day, row in cal['days'].items() for s in row if s['format']=='long_x'],
            [('Tuesday','5'), ('Thursday','5'), ('Saturday','5')])
        self.assertEqual(cal['newsletter'], {'day':'Sunday','format':'newsletter','separate_from_x':True,'genuine_material_required':True})
        self.assertEqual({s['category'] for s in slots}, set(cal['categories']))
        self.assertEqual(cal, self.ai.writing.state(self.owner, self.cid)['calendar'])
        with patch.object(self.ai.writing, 'day', return_value='2026-11-08'):
            self.assertEqual(self.ai.writing.state(self.owner, self.cid)['calendar'], cal)

    def test_revoked_expired_changed_or_stale_sources_withhold_new_bindings(self):
        for alias in ('PPP','PP','PAS','Pyramid','APAG','BPAS'):
            result = self.ai.intelligence.select(self.owner, 'Explain '+alias+' for an X post.', {'confirmed_profile':{'goals':[]}})
            self.assertEqual(len(result['approaches']), 1, alias)
        original_sources = copy.deepcopy(self.sync.cache._value['sources'])
        source = next(iter(self.sync.cache._value['sources'].values()))
        source['sha256'] = '0'*64
        self.assertFalse(self.ai.writing.state(self.owner, self.cid)['available'])
        self.sync.cache._value['sources'] = copy.deepcopy(original_sources)
        for source in self.sync.cache._value['sources'].values(): source['checked_at']=(now()-timedelta(seconds=301)).isoformat()
        self.assertFalse(self.ai.writing.state(self.owner,self.cid)['available'])
        self.sync.cache._value['sources'] = copy.deepcopy(original_sources)
        with patch.object(self.sync.scope, 'clock', return_value=now()+timedelta(days=2)):
            self.assertFalse(self.ai.writing.state(self.owner, self.cid)['available'])
        self.sync.scope.value['enabled'] = False
        self.assertFalse(self.ai.writing.state(self.owner, self.cid)['available'])

    def test_no_grant_never_activates_live_bound_mapping(self):
        intel = Intelligence(self.owner, source_context=self.sources)
        self.assertEqual(intel.select(self.owner,'PPP for my post',{'confirmed_profile':{'goals':[]}})['approaches'], [])

    def test_topic_choice_is_durable_idempotent_and_owner_scoped(self):
        command = self.choose_command()
        state = self.ai.writing.choose(self.owner, command)
        self.ai.writing.choose(self.owner, command)
        again = WritingSystem(self.owner, self.ai.intelligence, day=lambda:'2026-11-07').state(self.owner, self.cid)
        self.assertEqual(again['choice'], state['choice'])
        self.assertEqual(sum(e['kind']=='writing_topic_choice' for e in Context(self.owner).events()), 1)
        with self.assertRaises(PermissionError): self.ai.writing.choose(self.registry.owners['preview-native-two'], command)
        with self.assertRaises(BlockingIOError): self.ai.writing.choose(self.owner, {**command,'request_id':'changed','own_topic':'A different real topic'})

    def test_optional_slots_and_paused_conversation_fail_closed(self):
        with self.assertRaises(PermissionError): self.ai.writing.choose(self.owner, self.choose_command(slot_id='6'))
        state = self.ai.writing.choose(self.owner, self.choose_command(slot_id='6',optional_material_confirmed=True))
        self.assertTrue(state['current_slot']['optional'])
        original = self.owner.native.get_brain_dump_thread
        def paused(cid):
            result = copy.deepcopy(original(cid)); result['brain_dump']['paused_at']='synthetic-pause'; return result
        with patch.object(self.owner.native,'get_brain_dump_thread',side_effect=paused):
            with self.assertRaises(PermissionError): self.ai.writing.choose(self.owner,self.choose_command(request_id='paused'))

    def test_actual_prepare_includes_current_slot_positioning_and_no_synthetic_personal_evidence(self):
        prepared = self.prepare('Help me write an X post from my real design observation.')
        context = prepared['context']; wf=context['writing_workflow']
        self.assertTrue(wf['available']);self.assertEqual(wf['stage'],'topics')
        self.assertEqual(wf['current_slot']['id'],'1');self.assertEqual(wf['weekday'],'Saturday')
        texts=' '.join(d['text'] for d in context['approved_product_decisions'])
        self.assertIn('90%',texts);self.assertIn('six meaningfully different',texts)
        self.assertIn('source',prepared['request_json']);self.assertIn('writing_step',prepared['request_json'])
        self.assertLessEqual(len(prepared['request_json'].encode()),32000)

    def test_response_refuses_draft_before_choice_duplicate_or_ungrounded_topics(self):
        prepared=self.prepare('Help me write about a real design observation.')
        context=prepared['context'];ref=context['writing_workflow']['evidence'][0]['ref']
        options=[{'id':str(i),'text':'Distinct synthetic topic '+str(i),'evidence_refs':[ref]} for i in range(6)]
        valid={'reply':'Six options','follow_up_question':None,'writing_step':'topics','topic_options':options}
        result=validate_reply(copy.deepcopy(valid),context)
        self.assertEqual(len(result['writing_workflow']['topic_options']),6)
        for bad in ({'writing_step':'draft','topic_options':[]},
                {'writing_step':'topics','topic_options':options[:5]},
                {'writing_step':'topics','topic_options':[options[0]]*6},
                {'writing_step':'topics','topic_options':[{**o,'evidence_refs':['invented']} for o in options]}):
            with self.assertRaises(ValueError):validate_reply({'reply':'Candidate','follow_up_question':None,**bad},context)

    def test_mocked_topics_choice_draft_revision_approval_and_return(self):
        prepared=self.prepare('Help me develop an X post from a real design experience.')
        ref=prepared['context']['writing_workflow']['evidence'][0]['ref']
        options=[{'id':str(i),'text':s,'evidence_refs':[ref]} for i,s in enumerate([
            'A concrete design tradeoff','What a clearer label changes','When one less option helps',
            'Explaining an assumption before building','Testing a small visual decision','Choosing what to leave unchanged'])]
        self.answer('Six synthetic topic options for inspection.',step='topics',options=options)
        topics=self.send(prepared);turn=topics['conversation']['turns'][-1]
        with self.assertRaises(PermissionError):self.posts.save(self.owner,self.handoff(topics))
        chosen=self.ai.writing.choose(self.owner,self.choose_command(own_topic='',assistant_turn_id=turn['id'],option_id='0'))
        self.assertEqual(chosen['choice']['topic'],options[0]['text'])
        draft_request=self.prepare('Draft the topic I selected, using only my actual material.')
        self.answer('A small design choice can make the next step clearer.',step='draft')
        result=self.send(draft_request);draft=self.posts.save(self.owner,self.handoff(result))
        self.assertEqual(self.posts.context(draft)['status'],'saved_draft')
        self.posts.approve(self.owner,{'draft_id':draft['id'],'revision':1,'text_sha256':hashlib.sha256(draft['text'].encode()).hexdigest(),'confirmed':True,'request_id':'approve-new'})
        prior=WritingStore(self.owner.db).get(draft['id'])
        revised=WritingStore(self.owner.db).save(draft['id'],{'text':'One design decision can clarify the next step.','revision':1})
        self.assertEqual(self.posts.context(revised)['status'],'saved_draft')
        self.assertFalse(self.posts.context(revised)['published'])
        self.assertEqual(prior['source_snapshot'],revised['source_snapshot'])
        returned=WritingSystem(self.owner,self.ai.intelligence,day=lambda:'2026-11-07').state(self.owner,self.cid)
        self.assertEqual(returned['choice']['topic'],chosen['choice']['topic'])

    def test_source_correction_after_prepare_blocks_before_spend(self):
        prepared=self.prepare('Offer topics for an authentic X post.')
        self.sync.cache._value['sources'][page_id(self.mapping['applications'][0]['authority']['url'])]['sha256']='0'*64
        with self.assertRaises(BlockingIOError):self.ai.send(self.owner,self.cid,self.send_data(prepared))
        self.ai.key_reader.assert_not_called()
        with self.ai.ledger.locked() as state:self.assertEqual(self.ai.ledger.used(state),0)

    def test_long_slot_saves_to_existing_long_posts_storage_without_schema_change(self):
        self.ai.writing.choose(self.owner,self.choose_command(slot_id='5'))
        request=self.prepare('Write the chosen substantial long X explanation from my actual material.')
        self.assertEqual(request['context']['writing_workflow']['current_slot']['format'],'long_x')
        with self.owner.db.connect(readonly=True) as con:
            schema=[tuple(r) for r in con.execute('SELECT name,sql FROM sqlite_master ORDER BY name')]
        self.answer('A synthetic long explanation of a concrete design decision. '*7,step='draft')
        result=self.send(request)
        draft=self.posts.save(self.owner,self.handoff(result))
        self.assertEqual(draft['format'],'long_post');self.assertGreater(len(draft['text']),280)
        self.assertEqual(self.posts.save(self.owner,self.handoff(result))['id'],draft['id'])
        self.assertFalse(self.posts.context(draft)['published'])
        with self.owner.db.connect(readonly=True) as con:
            self.assertEqual(schema,[tuple(r) for r in con.execute('SELECT name,sql FROM sqlite_master ORDER BY name')])

    def test_actual_routes_require_csrf_and_do_not_submit_a_conversation_turn(self):
        from tools.founder_onboarding.runtime import make_handler
        handler=make_handler(self.registry,self.flow,journey=self.journey,conversation_ai=self.ai,source_context=self.sources,marketing_posts=self.posts)
        current=object.__new__(handler);current.path='/api/founder-writing?conversation_id='+self.cid
        current.local=lambda:True;current.session=lambda:True;current.selected=lambda fn:fn(self.owner,{})
        responses=[];current.respond=lambda code,body,*args:responses.append((code,body))
        handler.do_GET(current)
        self.assertEqual(responses[0][0],200);token=responses[0][1]['csrf']
        before=self.owner.native.get_brain_dump_thread(self.cid)
        command=self.choose_command();command['csrf']='wrong'
        def post(data):
            raw=json.dumps(data).encode();current.path='/api/founder-writing/choose';current.rfile=io.BytesIO(raw)
            current.headers={'Host':'127.0.0.1:8023','Origin':'http://127.0.0.1:8023','Content-Type':'application/json','Content-Length':str(len(raw))}
            handler.do_POST(current)
        with self.assertRaises(PermissionError):post(command)
        command['csrf']=token;post(command)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid),before)
        self.ai.key_reader.assert_not_called()

    def test_confirmed_topic_can_change_without_erasing_history_or_other_approvals(self):
        first=self.ai.writing.choose(self.owner,self.choose_command())
        second=self.ai.writing.choose(self.owner,self.choose_command(request_id='correction',own_topic='A different genuine design observation'))
        self.assertNotEqual(first['choice']['topic'],second['choice']['topic'])
        choices=[e for e in Context(self.owner).events() if e['kind']=='writing_topic_choice']
        self.assertEqual(len(choices),2)
        self.assertEqual(choices[0]['payload']['topic'],first['choice']['topic'])

    def test_post_source_revocation_also_invalidates_a_selected_topic(self):
        prepared=self.prepare('Offer six topics from my authorized writing source.')
        ref=prepared['context']['writing_workflow']['evidence'][0]['ref']
        options=[{'id':str(i),'text':'Synthetic distinct angle '+str(i),'evidence_refs':[ref]} for i in range(6)]
        self.answer('Six synthetic options.',step='topics',options=options)
        result=self.send(prepared);turn=result['conversation']['turns'][-1]
        self.ai.writing.choose(self.owner,self.choose_command(own_topic='',assistant_turn_id=turn['id'],option_id='0'))
        source=self.sources.list(self.owner)['sources'][0]
        self.sources.withdraw(self.owner,{'source_id':source['source_id'],'expected_revision':source['revision'],'status':'revoked','confirmed':True,'request_id':'revoke-topic-source'})
        self.assertFalse(self.ai.writing.state(self.owner,self.cid)['available'])

    def test_revision_without_post_keyword_retains_topic_and_positioning(self):
        choice=self.ai.writing.choose(self.owner,self.choose_command())
        prepared=self.prepare('Make it more direct, without a framework.')
        wf=prepared['context']['writing_workflow']
        self.assertEqual(wf['choice'],choice['choice'])
        self.assertEqual(prepared['context']['research_approaches'],[])
        self.assertIn('90%',' '.join(d['text'] for d in prepared['context']['approved_product_decisions']))

    def test_future_review_preserves_calendar_binding_without_approving_research(self):
        from types import SimpleNamespace
        from tools.founder_onboarding.notion_connection import NotionConnection
        self.sync.cache._value['notion_connection_state']='connected'
        before=self.sync.cache.read()
        connection=SimpleNamespace(require=lambda owner:None,authorize=lambda:None,
            cache=self.sync.cache,sync=self.sync,reviews={})
        result=NotionConnection.review(connection,self.owner)
        mapping=connection.reviews[result['review_sha256']]['mapping']
        verified(mapping,'mapping_sha256');verified(mapping['calendar'],'calendar_sha256')
        self.assertEqual(mapping['calendar']['decision_binding_sha256'],next(e['binding_sha256'] for e in mapping['decisions'] if e['id']=='fixed-framework-rotation'))
        self.assertEqual(self.sync.cache.read(),before)
        self.assertTrue(all(not m['production_eligible'] for m in connection.reviews[result['review_sha256']]['catalog']['methods']))


if __name__ == '__main__':unittest.main()
