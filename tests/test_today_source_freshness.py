"""Focused source freshness checks; synthetic documents and existing fake transport only."""
import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from test_today_context import evidence
from test_native_ai import NativeAITests
from src.today_context import ProjectEvidence
from src.owner_config import digest
from src.native_ai import canonical


class TodayFreshnessTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);(self.root/'docs').mkdir()
        self.file=self.root/'docs/synthetic-report.md';self.file.write_text('A synthetic evidence source. No private information.',encoding='utf8')
        self.value=evidence();self.value['entries'][0]['source_sha256']=hashlib.sha256(self.file.read_bytes()).hexdigest()
        self.packet=ProjectEvidence(self.value,digest(self.value),'a'*64,source_root=self.root)
        self.f=NativeAITests();self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.f.service.project_evidence=self.packet

    def prepare(self):
        return self.f.service.prepare(self.f.owner,'one',{'client_request_id':'source-check','text':'What next for my product?',
            'input_method':'text','project_evidence_sha256':self.packet.sha256})

    def test_repeated_checks_stable_and_request_time_comes_from_exact_saved_user_turn(self):
        p=self.prepare();a=self.f.service.snapshot(self.f.owner,'one',self.packet.sha256)
        b=self.f.service.snapshot(self.f.owner,'one',self.packet.sha256)
        self.assertEqual(a[2],b[2]);self.assertEqual(self.f.calls,[]);self.f.key.assert_not_called()
        payload=json.loads(a[2]);exposure=json.loads(payload['input'][1]['content'])
        self.assertEqual(exposure['request_created_at'],p['conversation']['turns'][-1]['created_at'])
        self.assertEqual(exposure['conversation_context']['project_evidence']['as_of'],'2026-10-27T00:00:00Z')
        self.assertEqual(exposure['conversation_context']['project_evidence']['source_verification']['status'],'selected_reference_hashes_match')
        self.assertIn('NOT a refreshed',payload['input'][0]['content'])

    def test_changed_reference_blocks_send_before_key_and_leaves_conversation_available(self):
        p=self.prepare();self.file.write_text('Corrected source, not the reviewed wording.',encoding='utf8')
        with self.assertRaises(PermissionError):self.f.send(p)
        self.f.key.assert_not_called();self.assertEqual(self.f.calls,[])
        status=self.f.service.status(self.f.owner)
        self.assertTrue(status['available']);self.assertIsNone(status['project_evidence'])
        self.assertEqual(len(self.f.native.get_conversation('one')['turns']),1)
        self.assertEqual(self.f.native.get_conversation('one')['turns'][0]['text'],'What next for my product?')

    def test_source_change_during_response_discards_reply_and_consumes_attempt(self):
        p=self.prepare()
        def delayed(wire,fence):
            with fence():pass
            self.file.write_text('New source after transmission.',encoding='utf8')
            return self.f.raw()
        self.f.service.transport=delayed
        with self.assertRaises(RuntimeError):self.f.send(p)
        self.assertEqual(len(self.f.native.get_conversation('one')['turns']),1)
        with self.f.ledger.locked() as state:self.assertEqual(self.f.ledger.used(state),1)

    def test_missing_reference_has_no_stale_or_synthetic_replacement(self):
        self.file.unlink()
        with self.assertRaises(PermissionError):self.packet.selected(self.f.owner,self.packet.sha256)
        self.assertIsNone(self.packet.option(self.f.owner));self.assertEqual(self.f.calls,[])

    def test_only_reviewed_docs_paths_are_admitted(self):
        for ref in ['docs/../other-owner.md','README.md','C:/unapproved.md','docs\\synthetic-report.md']:
            value=copy.deepcopy(self.value);value['entries'][0]['source_ref']=ref
            packet=ProjectEvidence(value,digest(value),'a'*64,source_root=self.root)
            with self.assertRaises(PermissionError):packet.selected(self.f.owner,packet.sha256)

    def test_exact_request_preview_hash_bytes_and_runtime_owner_facts(self):
        p=self.prepare();wire=p['request_json'].encode('utf8')
        self.assertEqual(hashlib.sha256(wire).hexdigest(),p['ticket']['request_sha256'])
        self.assertEqual(len(wire),p['request_bytes'])
        data=json.loads(json.loads(p['request_json'])['input'][1]['content'])
        facts=data['conversation_context']['runtime_facts']
        self.assertEqual(facts['source_id'],'runtime-owner:native')
        self.assertFalse(facts['capabilities']['build_read']);self.assertFalse(facts['capabilities']['build_mutations'])
        self.assertTrue(facts['capabilities']['native_write'])
        self.assertTrue(all(value is False for value in facts['external_context'].values()))
        self.assertNotIn('UNRELATED_PRIVATE_SENTINEL',p['request_json'])
        self.assertEqual(self.f.calls,[]);self.f.key.assert_not_called()
        saved=self.f.send(p)['conversation']
        self.assertEqual(saved['turns'][-1]['response_diagnostic']['runtime_facts'],facts)

    def test_bounded_ordinary_file_only_and_mutated_copy_cannot_expand_selection(self):
        option=self.packet.option(self.f.owner);option['entries'][0]['source_ref']='unapproved.md'
        self.assertEqual(self.packet.option(self.f.owner)['entries'][0]['source_ref'],'docs/synthetic-report.md')
        self.file.write_bytes(b'x'*262145)
        with self.assertRaises(PermissionError):self.packet.selected(self.f.owner,self.packet.sha256)


if __name__=='__main__':unittest.main()
