"""Plan-driven founder preview: new focused synthetic cases, no external calls."""
import copy
import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from tools.hosted_runtime import bootstrap
from tools.founder_onboarding.runtime import create_owners, resume_owners
from tools.founder_onboarding.growth import Context, ManualFlow, JourneyMarketing, GOALS, NICHES, PACES, validate, recommendations, today
from tools.founder_onboarding.oauth import Refused

WORK = Path(__file__).resolve().parents[1] / '.test-tmp/founder-growth-tests'
WORK.mkdir(parents=True, exist_ok=True)


class GrowthTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(dir=WORK)
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name)
        self.scope = bootstrap()
        self.scope.__enter__()
        self.addCleanup(self.scope.__exit__, None, None, None)
        self.registry = create_owners(self.folder)
        self.addCleanup(self.close)
        self.owner = self.registry.owners['founder-test']
        self.context = Context(self.owner)
        self.flow = ManualFlow(self.context)
        self.engine = JourneyMarketing(self.owner, self.context)

    def close(self):
        for owner in self.registry.owners.values():
            pin = getattr(owner.db, '_readonly_pin', None)
            if pin: pin.close()

    def answers(self):
        a = self.flow.public()['answers']
        a.update(name='Synthetic tester', goals=[GOALS[1], GOALS[2], GOALS[5]], interests=['SaaS', 'AI', 'Indie Hacking'],
            inspirations=['levelsio'], purpose_detail='Explore a service that helps independent shop owners.')
        a['growth'] = {'days': 60, 'pace': 'Modest', 'targets': copy.deepcopy(PACES['Modest'])}
        return a

    def confirm(self, a=None, request='confirm-1'):
        a = a or self.answers()
        self.flow.update({'answers': a, 'revision': self.flow.public()['revision'], 'request_id': 'draft-' + request})
        self.flow.confirm({'confirmed': True, 'revision': self.flow.public()['revision'], 'request_id': request})
        return a

    def complete(self, view, task):
        return self.engine.complete({'task_id': task['id'], 'task': task['text'], 'context_sha256': view['context_sha256'], 'confirmed': True})

    def test_compact_read_metadata_tracks_real_sessions_without_writing_on_view(self):
        self.confirm()
        before = self.context.events()
        initial = self.engine.view()['journey']
        self.assertEqual(self.context.events(), before)
        self.assertEqual(initial['recorded_sessions'], 0)
        self.assertEqual(initial['name'], 'Synthetic tester')
        baseline = initial['baseline_confirmed_at']
        self.engine.start({'start': True})
        after = self.engine.view()['journey']
        self.assertEqual(after['recorded_sessions'], 1)
        self.assertEqual(after['baseline_confirmed_at'], baseline)
        self.engine.start({'start': True})
        self.assertEqual(self.engine.view()['journey']['recorded_sessions'], 1)
        answers = self.answers()
        answers['growth']['days'] = 90
        self.confirm(answers, request='compact-plan-correction')
        revised = self.engine.view()['journey']
        self.assertEqual(revised['baseline_plan']['days'], 60)
        self.assertEqual(revised['plan']['days'], 90)

    def test_manual_multiselect_limits_and_no_x_connection(self):
        a = self.confirm()
        self.assertEqual(len(GOALS), 7)
        self.assertEqual(len(NICHES), 12)
        self.assertEqual(self.flow.public()['answers']['goals'], a['goals'])
        self.assertTrue(self.flow.public()['manual_allowed'])
        self.assertFalse(self.flow.public()['authorized'])
        with self.assertRaises(Refused): self.flow.begin('browser')
        with self.assertRaises(Refused): self.flow.read_profile()
        bad = copy.deepcopy(a)
        bad['interests'].append('Fourth')
        with self.assertRaises(Refused): validate(bad)
        bad = copy.deepcopy(a)
        bad['growth']['targets']['business_minutes'] = 0
        with self.assertRaises(Refused): validate(bad)

    def test_creator_catalogue_changes_with_choices_without_fabricated_source(self):
        a = self.answers()
        first = recommendations(a)
        a.update(goals=[GOALS[4]], interests=['Self-improvement'], purpose_detail='')
        second = recommendations(a)
        self.assertNotEqual([p['handle'] for p in first], [p['handle'] for p in second])
        self.assertIn('thedankoe', [p['handle'] for p in second])
        self.assertTrue(all('not X-discovered' in p['provenance'] and p['reason'] for p in first + second))

    def test_sixty_day_modest_context_reaches_original_start_and_receipts(self):
        self.confirm()
        opened = self.engine.start({'start': True})
        self.assertEqual(opened['provider_called'], False)
        self.assertIn('60-day modest', opened['opening'])
        view = opened['context']
        self.assertEqual(len(view['briefing']['cards']), 3)
        business = next(p for p in view['priorities'] if p['category'] == 'business')
        self.assertIn('45 minutes', business['text'])
        updated = self.complete(view, business)
        receipt = next(r for r in updated['completed'] if r['task_id'] == business['id'])
        self.assertEqual(receipt['owner'], self.owner.id)
        self.assertEqual(receipt['task'], business['text'])
        self.assertEqual(receipt['evidence'], 'user_reported_completion')
        self.assertTrue(receipt['confirmed_at'])
        self.assertNotIn(business['id'], [p['id'] for p in updated['priorities']])
        self.assertIn('You confirmed:', self.engine.start({'start': True})['opening'])
        corrected = self.engine.undo({'receipt_id': receipt['receipt_id'], 'revision': receipt['revision'], 'reason': 'Synthetic mistaken click', 'confirmed': True})
        self.assertIn(business['id'], [p['id'] for p in corrected['priorities']])
        self.assertTrue(corrected['corrections'])
        record = self.engine.store.get(receipt['receipt_id'])
        self.assertGreaterEqual(len(record['reviews']), 2)

    def test_stale_briefing_cannot_confirm_work_after_note_and_note_retry_is_once(self):
        self.confirm()
        view = self.engine.start({'start': True})['context']
        note = {'kind': 'decision', 'text': 'Research before choosing an offer.', 'request_id': 'note-1'}
        self.engine.note(note)
        self.engine.note(note)
        with self.assertRaises(BlockingIOError): self.complete(view, view['priorities'][0])
        fresh = self.engine.view()
        self.assertEqual(len(fresh['journey']['notes']), 1)
        self.assertIn(note['text'], self.engine.start({'start': True})['opening'])

    def test_profile_edit_keeps_history_and_new_day_uses_new_pace(self):
        a = self.confirm()
        view = self.engine.start({'start': True})['context']
        self.complete(view, view['priorities'][0])
        a['growth'] = {'days': 90, 'pace': 'Light', 'targets': copy.deepcopy(PACES['Light'])}
        self.confirm(a, request='revision-2')
        edited = self.engine.view()
        self.assertEqual(edited['journey']['plan']['pace'], 'Light')
        self.assertEqual(edited['journey']['context_revisions'], 2)
        self.assertTrue(edited['completed'])
        tomorrow = (datetime.fromisoformat(today()) + timedelta(days=1)).date().isoformat()
        next_engine = JourneyMarketing(self.owner, self.context, day=lambda: tomorrow)
        new = next_engine.start({'start': True})['context']
        self.assertEqual(new['journey']['day'], 2)
        self.assertIn('30 minutes', new['priorities'][0]['text'])
        self.assertTrue(any(t['planned_for'] == today() for t in new['journey']['activities']))

    def test_restart_recovers_same_owner_state_without_credential_reads(self):
        self.confirm()
        view = self.engine.start({'start': True})['context']
        self.complete(view, view['priorities'][0])
        self.engine.note({'kind': 'note', 'text': 'Synthetic progress survives restart.', 'request_id': 'restart-note'})
        before = self.engine.view()
        (self.folder / 'onboarding.dpapi').write_bytes(b'SYNTHETIC TOKEN VAULT - MUST NOT BE READ')
        self.close()
        original = Path.open
        def reject_credentials(path, *args, **kwargs):
            if path.suffix == '.dpapi': raise AssertionError('Credential read attempted')
            return original(path, *args, **kwargs)
        with patch.object(Path, 'open', reject_credentials):
            self.registry = resume_owners(self.folder)
            context = Context(self.registry.owners['founder-test'])
            after = JourneyMarketing(self.registry.owners['founder-test'], context).view()
            self.assertEqual(after['journey'], before['journey'])
            self.assertEqual(after['completed'], before['completed'])
            self.assertEqual(ManualFlow(context).public()['answers'], self.flow.public()['answers'])

    def test_owner_and_receipt_boundaries_refuse_cross_store_context(self):
        self.confirm()
        other = self.registry.owners['preview-native-two']
        self.assertIsNone(Context(other).snapshot()['confirmed'])
        with self.assertRaises(Refused): JourneyMarketing(other, self.context)
        path = self.folder / 'founder-test-access.json'
        receipt = json.loads(path.read_text())
        receipt['source'] = str(self.folder.parent / 'not-an-owner.sqlite3')
        path.write_text(json.dumps(receipt))
        with self.assertRaises(Refused): resume_owners(self.folder)

    def test_existing_conversation_corrections_are_not_reset_by_saved_plan(self):
        self.confirm()
        self.engine.start({'start': True})
        cid = 'founder-onboarding-confirmation'
        message = 'Actually, switch my marketing sprint to 90 days instead.'
        self.owner.native.start_conversation_turn(cid, message, 'text')
        self.owner.native.save_conversation_assistant_turn(cid, 'Your correction is saved locally.', model='offline')
        view = self.engine.view()
        self.assertEqual(view['objective']['days'], 90)
        self.assertEqual(view['journey']['plan']['days'], 60)
        self.assertTrue(view['journey']['conversation_objective_differs'])
        self.assertIn(message, view['briefing']['intro'])

    def test_paused_confirmation_and_failed_bookkeeping_do_not_duplicate_or_reset(self):
        a = self.answers()
        self.flow.update({'answers': a, 'revision': 0, 'request_id': 'draft-a'})
        original = self.context.append
        with patch.object(self.context, 'append', side_effect=OSError('Synthetic save failure')):
            with self.assertRaises(OSError): self.context.confirm(a, 1, 'confirm-a')
        self.context.confirm(a, 1, 'confirm-b')
        view = self.owner.native.get_brain_dump_thread('founder-onboarding-confirmation')
        self.assertEqual(sum(t['speaker'] == 'user' for t in view['turns']), 1)
        self.owner.native.set_brain_dump_paused(view['id'], True)
        a['growth']['days'] = 90
        state = self.context.snapshot()
        with self.assertRaises(BlockingIOError): self.context.confirm(a, state['revision'], 'paused')
        self.assertEqual(self.context.snapshot()['confirmed']['answers']['growth']['days'], 60)


if __name__ == '__main__': unittest.main(verbosity=2)
