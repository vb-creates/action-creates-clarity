"""Deterministic same-owner direction retention, without AI or private data."""
import unittest
from src.brain_dump_memory import conversation_context, MAX_CONTEXT_BYTES, byte_size

def row(n,text,speaker='user',cid='saved'):
    return {'id':str(n),'conversation_id':cid,'sequence':n,'speaker':speaker,'text':text,'created_at':f'2026-10-31T10:{n%60:02}:00+00:00'}

class ContinuityTests(unittest.TestCase):
    def test_short_followup_keeps_relevant_original_goal_under_status_noise(self):
        goal=row(1,'I want to finish ACC by using ACC daily, then grow my business.')
        history=[goal]+[row(n,'ACC business context connection status update.') for n in range(2,30)]
        view={'id':'current','turns':[row(40,'How do I improve ACC for my business?',cid='current'),row(41,'help me with my entrepreneurship journey.',cid='current')]}
        context=conversation_context(view,history,retrieval_available=True,recall_recent=True)
        supplied=context['historical_user_statements']
        self.assertIn('1',[entry['turn_id'] for entry in supplied])
        chosen=next(entry for entry in supplied if entry['turn_id']=='1')
        self.assertEqual(chosen['text'],goal['text'])
        self.assertEqual(chosen['evidence_status'],'unreviewed_user_statement')
        self.assertLessEqual(byte_size(context),MAX_CONTEXT_BYTES)
        self.assertLessEqual(len(supplied),8)

    def test_unrelated_user_goal_and_assistant_invention_are_not_profile_facts(self):
        history=[row(1,'My goal is gardening with roses.'),row(2,'I want ACC to sell ten million copies.','assistant')]
        view={'id':'current','turns':[row(40,'What should I build in ACC?',cid='current')]}
        context=conversation_context(view,history,retrieval_available=True,recall_recent=True)
        self.assertEqual(context['historical_user_statements'],[])

    def test_explicit_topic_change_does_not_carry_acc_into_gardening(self):
        history=[row(1,'I want to finish ACC.')]
        view={'id':'current','turns':[row(40,'We are building ACC.',cid='current'),row(41,'Different topic: help me grow roses.',cid='current')]}
        context=conversation_context(view,history,retrieval_available=True,recall_recent=True)
        self.assertFalse(context['context_limits']['followup_uses_prior_user_topic'])
        self.assertEqual(context['historical_user_statements'],[])

    def test_recent_user_correction_is_retained_as_source_not_execution_permission(self):
        history=[row(1,'My goal is to sell ACC immediately.'),row(2,'Correction: I want to use ACC myself first; no selling yet.')]
        view={'id':'current','turns':[row(40,'What should we do next with ACC?',cid='current')]}
        context=conversation_context(view,history,retrieval_available=True,recall_recent=True)
        self.assertIn('2',[entry['turn_id'] for entry in context['historical_user_statements']])
        self.assertNotIn('confirmed',str(context['historical_user_statements']))
