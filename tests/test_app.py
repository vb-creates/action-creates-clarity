"""Regression coverage for the local daily flow and the AI/persistence boundary."""

import copy
import io
import json
import os
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from src.config import ROOT
from src.db import Database
from src.language import (ACC_HUMAN_LANGUAGE_CONTRACT, CONVERSATION_LANGUAGE_EXTENSION,
                          FINAL_OUTPUT_LANGUAGE_EXTENSION, GATE_LANGUAGE_EXTENSION,
                          LEARN_LANGUAGE_EXTENSION, POST_LANGUAGE_EXTENSION)
from src.processing import (BUILD_CONVERSATION_PROMPT, CONVERSATION_PROMPT, CONVERSATION_SCHEMA, LEARN_PROMPT, LEARN_SCHEMA, SCHEMA, SYSTEM_PROMPT, UNDERSTANDING_GATE_PROMPT, X_LENGTH_CONTRACT, LearnRequestError, LiveRequestError, ValidationError,
                            call_conversation_response, call_learn_web, call_openai, finalize_conversation, normalize_conversation_response, offline_result, parse_candidates, process_session, retry_conversation_turn, retry_learn, run_learn, submit_conversation_turn, validate_learn_result, validate_result,
                            offline_conversation_response, refresh_session_learn, validate_schema, x_length)
from src.fixture_social_provider import FixtureSocialProvider
from src.server import make_handler, validate_session
from src.social_discovery import (DiscoveryOutcome, DiscoveryRuntimeError, DiscoveryTrace,
                                  _anchor_post_score, business_evidence, derive_queries, discover_new_people)
from src.social_provider import DiscoveredAccount, PostComment, RecentPost, SocialDiscoveryError

SAMPLE = json.loads((ROOT / "tests" / "fixtures" / "synthetic-daily-session.json").read_text(encoding="utf-8"))
VARANASI_CONFLICT = json.loads((ROOT / "tests" / "fixtures" / "varanasi-household-conflict.json").read_text(encoding="utf-8"))
PROCESS_GATE = {"decision": "process", "summary": None, "question": None}


class AnchorFixtureProvider:
    """Realistic public-data fixture for trusted-anchor discovery tests."""

    name = "anchor-fixture"

    def __init__(self):
        self.calls = {"accounts": 0, "posts": 0, "comments": 0}
        self.anchors = {
            "anchorone": self.account("anchor-1", "AnchorOne", "Founder writing about startup products and customers."),
            "anchortwo": self.account("anchor-2", "AnchorTwo", "Creator teaching offers, newsletters, and independent business."),
        }
        self.people = {
            str(index): self.account(str(index), f"Builder{index}", "Solo founder building AI software products. I sell a newsletter course and consult clients.")
            for index in range(1, 6)
        }
        self.people["noise"] = self.account("noise", "Noise", "Daily motivation, fantasy stories, and positive vibes only.")

    @staticmethod
    def account(account_id, handle, bio):
        return DiscoveredAccount(
            provider="anchor-fixture", provider_account_id=account_id, handle="@" + handle,
            name=handle, bio=bio, follower_count=500 + len(account_id), following_count=100,
            most_recent_post_id=None, profile_url=f"https://x.com/{handle}",
            fetched_at=datetime.now(timezone.utc).isoformat(), source_payload={"fixture": True, "id": account_id},
        )

    def get_account_by_handle(self, handle):
        self.calls["accounts"] += 1
        return self.anchors[handle.lstrip("@").casefold()]

    def get_accounts(self, account_ids):
        self.calls["accounts"] += 1
        all_accounts = {item.provider_account_id: item for item in [*self.anchors.values(), *self.people.values()]}
        return [all_accounts[account_id] for account_id in account_ids if account_id in all_accounts]

    def get_recent_posts(self, account_ids, limit_per_account):
        self.calls["posts"] += 1
        posts = []
        for account_id in account_ids:
            if account_id.startswith("anchor-"):
                account = next(item for item in self.anchors.values() if item.provider_account_id == account_id)
                text = "A startup product needs customer validation before you improve the offer."
                post_id = "anchor-post-" + account_id
                reply_count = 30
            elif account_id in self.people:
                account = self.people[account_id]
                text = "I am validating my SaaS product with customers and testing pricing for my offer."
                post_id = "candidate-post-" + account_id
                reply_count = 0
            else:
                continue
            posts.append(RecentPost(
                provider=self.name, provider_post_id=post_id, provider_account_id=account_id, text=text,
                published_at=datetime.now(timezone.utc).isoformat(), url=f"https://x.com/{account.handle.lstrip('@')}/status/{post_id}",
                fetched_at=datetime.now(timezone.utc).isoformat(), source_payload={"data": {"reply_count": reply_count}},
            ))
        return posts

    def get_post_comments(self, post_ids, limit_per_post):
        self.calls["comments"] += 1
        comments = []
        for post_id in post_ids:
            anchor_id = post_id.removeprefix("anchor-post-")
            authors = list(self.people.values()) if anchor_id == "anchor-1" else [self.people["1"], self.people["noise"]]
            for author in authors[:limit_per_post]:
                comments.append(PostComment(
                    provider=self.name, provider_comment_id=f"comment-{post_id}-{author.provider_account_id}", provider_post_id=post_id,
                    author=author, text="I am testing this with my own business this week.",
                    published_at=datetime.now(timezone.utc).isoformat(), url=f"https://x.com/{author.handle.lstrip('@')}/status/comment-{post_id}-{author.provider_account_id}",
                    fetched_at=datetime.now(timezone.utc).isoformat(), source_payload={"fixture": True, "parent": post_id},
                ))
        return comments


class AnchorTimelinePoolProvider(AnchorFixtureProvider):
    """Provides an old pinned-looking item before a current business post."""

    def __init__(self):
        super().__init__()
        self.anchor_post_limits = []
        self.comment_post_ids = []

    def get_recent_posts(self, account_ids, limit_per_account):
        self.calls["posts"] += 1
        posts = []
        for account_id in account_ids:
            if not account_id.startswith("anchor-"):
                self.calls["posts"] -= 1
                return super().get_recent_posts(account_ids, limit_per_account)
            self.anchor_post_limits.append(limit_per_account)
            account = next(item for item in self.anchors.values() if item.provider_account_id == account_id)
            fetched_at = datetime.now(timezone.utc).isoformat()
            posts.extend([
                RecentPost(
                    provider=self.name, provider_post_id="old-" + account_id, provider_account_id=account_id,
                    text="A pinned personal link.", published_at=(datetime.now(timezone.utc) - timedelta(days=30)).isoformat(),
                    url=f"https://x.com/{account.handle.lstrip('@')}/status/old-{account_id}", fetched_at=fetched_at,
                    source_payload={"data": {"reply_count": 100}},
                ),
                RecentPost(
                    provider=self.name, provider_post_id="anchor-post-" + account_id, provider_account_id=account_id,
                    text="A startup product needs customer validation before you improve the offer.", published_at=fetched_at,
                    url=f"https://x.com/{account.handle.lstrip('@')}/status/anchor-post-{account_id}", fetched_at=fetched_at,
                    source_payload={"data": {"reply_count": 30}},
                ),
            ])
        return posts

    def get_post_comments(self, post_ids, limit_per_post):
        self.comment_post_ids.extend(post_ids)
        return super().get_post_comments(post_ids, limit_per_post)


class StaleAnchorTimelineProvider(AnchorFixtureProvider):
    """A fixture where the anchor pool must stop before comment retrieval."""

    def get_recent_posts(self, account_ids, limit_per_account):
        if not any(account_id.startswith("anchor-") for account_id in account_ids):
            return super().get_recent_posts(account_ids, limit_per_account)
        self.calls["posts"] += 1
        account_id = account_ids[0]
        account = next(item for item in self.anchors.values() if item.provider_account_id == account_id)
        return [RecentPost(
            provider=self.name, provider_post_id="old-" + account_id, provider_account_id=account_id,
            text="An old personal link.", published_at=(datetime.now(timezone.utc) - timedelta(days=30)).isoformat(),
            url=f"https://x.com/{account.handle.lstrip('@')}/status/old-{account_id}",
            fetched_at=datetime.now(timezone.utc).isoformat(), source_payload={"data": {"reply_count": 0}},
        )]


class ReplyRankingAnchorProvider(AnchorFixtureProvider):
    """A reply has more engagement, but only the top-level post may open comments."""

    def __init__(self):
        super().__init__()
        self.comment_post_ids = []

    def get_recent_posts(self, account_ids, limit_per_account):
        if not any(account_id.startswith("anchor-") for account_id in account_ids):
            return super().get_recent_posts(account_ids, limit_per_account)
        self.calls["posts"] += 1
        account_id = account_ids[0]
        account = next(item for item in self.anchors.values() if item.provider_account_id == account_id)
        fetched_at = datetime.now(timezone.utc).isoformat()
        return [
            RecentPost(
                provider=self.name, provider_post_id="reply-" + account_id, provider_account_id=account_id,
                text="A startup product needs customer validation before you improve the offer.", published_at=fetched_at,
                url=f"https://x.com/{account.handle.lstrip('@')}/status/reply-{account_id}", fetched_at=fetched_at,
                source_payload={"data": {"in_reply_to_status_id_str": "parent-post", "reply_count": 100}},
            ),
            RecentPost(
                provider=self.name, provider_post_id="anchor-post-" + account_id, provider_account_id=account_id,
                text="Writing clearly makes you more useful to people around you.", published_at=fetched_at,
                url=f"https://x.com/{account.handle.lstrip('@')}/status/anchor-post-{account_id}", fetched_at=fetched_at,
                source_payload={"data": {"reply_count": 20}},
            ),
        ]

    def get_post_comments(self, post_ids, limit_per_post):
        self.comment_post_ids.extend(post_ids)
        return super().get_post_comments(post_ids, limit_per_post)


class RepostTimelineAnchorProvider(AnchorFixtureProvider):
    """Models the cached SocialData shape that stopped Test 3 on Justin's repost."""

    def get_recent_posts(self, account_ids, limit_per_account):
        if not any(account_id.startswith("anchor-") for account_id in account_ids):
            return super().get_recent_posts(account_ids, limit_per_account)
        self.calls["posts"] += 1
        fetched_at = datetime.now(timezone.utc).isoformat()
        posts = []
        for account_id in account_ids:
            account = next(item for item in self.anchors.values() if item.provider_account_id == account_id)
            posts.extend([
                RecentPost(
                    provider=self.name, provider_post_id="repost-" + account_id, provider_account_id=account_id,
                    text="RT @someone: A startup product needs customer validation.", published_at=fetched_at,
                    url=f"https://x.com/{account.handle.lstrip('@')}/status/repost-{account_id}", fetched_at=fetched_at,
                    source_payload={"data": {"reply_count": 100, "retweeted_status": {"id": "original"}}},
                ),
                RecentPost(
                    provider=self.name, provider_post_id="anchor-post-" + account_id, provider_account_id=account_id,
                    text="A startup product needs customer validation before you improve the offer.", published_at=fetched_at,
                    url=f"https://x.com/{account.handle.lstrip('@')}/status/anchor-post-{account_id}", fetched_at=fetched_at,
                    source_payload={"data": {"reply_count": 30}},
                ),
            ])
        return posts


class ProviderFailureAfterFirstAnchor(AnchorFixtureProvider):
    """A local failure after first-anchor comments prove runtime diagnostics retain progress."""

    def get_account_by_handle(self, handle):
        if handle.lstrip("@").casefold() == "anchortwo":
            raise SocialDiscoveryError("fixture provider unavailable after first anchor")
        return super().get_account_by_handle(handle)


class OnlyNoiseAfterFirstAnchorProvider(ProviderFailureAfterFirstAnchor):
    """The available anchor data is valid, but its commenters fail the quality bar."""

    def get_post_comments(self, post_ids, limit_per_post):
        self.calls["comments"] += 1
        post_id = post_ids[0]
        author = self.people["noise"]
        return [PostComment(
            provider=self.name, provider_comment_id="noise-" + post_id, provider_post_id=post_id,
            author=author, text="I am testing this with my own business this week.",
            published_at=datetime.now(timezone.utc).isoformat(), url=f"https://x.com/{author.handle.lstrip('@')}/status/noise-{post_id}",
            fetched_at=datetime.now(timezone.utc).isoformat(), source_payload={"fixture": True, "parent": post_id},
        )]


class AllAnchorsFailProvider(AnchorFixtureProvider):
    """No configured anchor can supply usable discovery data."""

    def get_account_by_handle(self, handle):
        raise SocialDiscoveryError("fixture provider unavailable")


class BatchProfileFailureAfterFirstAnchorProvider(ProviderFailureAfterFirstAnchor):
    """Models Test 5: one anchor fails and the batch profile endpoint then fails."""

    def __init__(self):
        super().__init__()
        self.profile_batches = []

    def get_accounts(self, account_ids):
        self.profile_batches.append(list(account_ids))
        if len(account_ids) > 1:
            raise SocialDiscoveryError("fixture profile batch unavailable")
        return super().get_accounts(account_ids)


class OneCandidateProfileFailureProvider(AnchorFixtureProvider):
    """One individual profile lookup fails after the bounded batch fallback."""

    def get_accounts(self, account_ids):
        if len(account_ids) > 1:
            raise SocialDiscoveryError("fixture profile batch unavailable")
        if account_ids == ["2"]:
            raise SocialDiscoveryError("fixture profile unavailable")
        return super().get_accounts(account_ids)


class OneCandidateTimelineFailureProvider(AnchorFixtureProvider):
    """One candidate timeline is unavailable while other public evidence remains usable."""

    def get_recent_posts(self, account_ids, limit_per_account):
        if account_ids == ["2"]:
            raise SocialDiscoveryError("fixture candidate timeline unavailable")
        return super().get_recent_posts(account_ids, limit_per_account)


class AllCandidateProfilesFailProvider(AnchorFixtureProvider):
    def get_accounts(self, account_ids):
        raise SocialDiscoveryError("fixture profiles unavailable")


class AllCandidateTimelinesFailProvider(AnchorFixtureProvider):
    def get_recent_posts(self, account_ids, limit_per_account):
        if not any(account_id.startswith("anchor-") for account_id in account_ids):
            raise SocialDiscoveryError("fixture candidate timelines unavailable")
        return super().get_recent_posts(account_ids, limit_per_account)


class DailyFlowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = Database(Path(self.temp.name) / "test.sqlite3")
        self.offline = patch.dict(os.environ, {"ACC_AI_MODE": "offline", "ACC_SOCIAL_PROVIDER": "disabled", "ACC_SOCIAL_ANCHORS": ""})
        self.offline.start()
        self.addCleanup(self.offline.stop)

    def session(self, identity="session-1", **overrides):
        data = {"id": identity, **SAMPLE, **overrides}
        return self.db.create_session(validate_session(data))

    def conversation(self, identity="conversation-1", **overrides):
        data = {"id": identity, "date": "2026-09-04", "title": "Talk it through", **overrides}
        return self.db.create_conversation(data)

    def stored_network_candidate(self, session, identity, origin, handle, name, rank=None, provider=None, assessment=None, extra=None):
        """Insert only test evidence; production discovery remains exercised through its own tests."""
        social_account_id = None
        with self.db.connect() as con:
            if provider:
                social_account_id = f"social-{identity}"
                con.execute(
                    "INSERT INTO social_accounts(id,provider,provider_account_id,handle,handle_key,name,bio,profile_url,profile_payload,profile_fetched_at,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (social_account_id, provider, f"provider-{identity}", handle, handle.lstrip("@").casefold(), name,
                     "A stored profile.", f"https://x.example/{handle.lstrip('@')}", json.dumps({"raw": "provider-payload-must-not-enter-context"}),
                     "2026-09-23T00:00:00+00:00", "2026-09-23T00:00:00+00:00", "2026-09-23T00:00:00+00:00"),
                )
            supplied = {"handle": handle, "name": name, "posts": [{"text": "giant-provider-payload-must-not-enter-context" * 1000}], **(extra or {})}
            con.execute(
                "INSERT INTO networking_candidates(id,session_id,supplied_data,selected,rank,assessment,social_account_id,origin) VALUES(?,?,?,?,?,?,?,?)",
                (identity, session["id"], json.dumps(supplied), int(rank is not None), rank,
                 json.dumps(assessment or {"why_you": "A prior generated relevance assessment."}), social_account_id, origin),
            )

    def stored_memory(self, session, identity, kind, category, evidence_type, text, quote=None):
        with self.db.connect() as con:
            con.execute(
                "INSERT INTO memories(id,kind,category,evidence_type,text,created_at) VALUES(?,?,?,?,?,?)",
                (identity, kind, category, evidence_type, text, f"{session['date']}T00:00:00+00:00"),
            )
            con.execute(
                "INSERT INTO memory_sources(memory_id,session_id,quote,mode,source_kind) VALUES(?,?,?,?,?)",
                (identity, session["id"], quote or text, "ai", "raw_session"),
            )

    def stored_build(self, session, identity, action, status="todo"):
        with self.db.connect() as con:
            con.execute(
                "INSERT INTO daily_build_actions(id,session_id,date,action,reasoning,done_when,status) VALUES(?,?,?,?,?,?,?)",
                (identity, session["id"], session["date"], action, "A prior ACC suggestion.", "It is recorded.", status),
            )

    def grounded_result(self, source_quote):
        return {
            "reflection": {key: "Grounded reflection." for key in ["headline", "learned", "changed", "tension", "evidence", "challenge"]},
            "posts": [{"text": "A grounded post.", "rationale": "It is supported by the supplied source.", "source_quote": source_quote} for _ in range(3)],
            "network": [],
            "build_action": {"action": "Build one small thing.", "reasoning": "It creates a testable result.", "done_when": "One person can use it."},
            "memory": [{"kind": "person", "category": "goals", "evidence_type": "stated_goal", "text": "The user stated a goal.", "source_quote": source_quote}],
        }

    def test_complete_flow_survives_database_reopen(self):
        saved = self.session()
        result = process_session(self.db, saved["id"])
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["raw_brain_dump"], SAMPLE["raw_brain_dump"])
        self.assertEqual(len(result["posts"]), 3)
        self.assertTrue(all(x_length(p["text"]) <= 280 for p in result["posts"]))
        self.assertEqual(sum(n["selected"] for n in result["network"]), 5)
        self.assertEqual(len(result["network"]), 6)
        self.assertTrue(result["build_action"]["done_when"])
        self.assertTrue(self.db.memory()["person"])
        self.assertTrue(self.db.memory()["business"])
        self.db.update_status("posts", result["posts"][0]["id"], "selected")
        self.db.update_status("actions", result["build_action"]["id"], "done")
        reopened = Database(self.db.path).get_session(saved["id"])
        self.assertEqual(reopened["raw_brain_dump"], SAMPLE["raw_brain_dump"])
        self.assertEqual(reopened["posts"][0]["status"], "selected")
        self.assertEqual(reopened["build_action"]["status"], "done")
        self.assertEqual(self.db.export()["sessions"][0]["id"], saved["id"])

    def test_raw_log_is_append_only_and_duplicate_save_is_idempotent(self):
        saved = self.session()
        self.session()
        self.assertEqual(len(self.db.list_sessions()), 1)
        for sql in ["UPDATE daily_sessions SET raw_brain_dump='replacement' WHERE id=?", "DELETE FROM daily_sessions WHERE id=?"]:
            with self.assertRaises(sqlite3.IntegrityError):
                with self.db.connect() as con:
                    con.execute(sql, (saved["id"],))
        with self.assertRaises(ValueError):
            self.session(raw_brain_dump="Different input")
        self.assertEqual(self.db.get_session(saved["id"])["raw_brain_dump"], SAMPLE["raw_brain_dump"])

    def test_later_session_receives_earlier_context_and_memory(self):
        first = process_session(self.db, self.session()["id"])
        second = self.session("session-2", date="2026-09-05", raw_brain_dump="I built the memory screen. A customer tried it and asked for clearer source links. I want to test one improvement today.")
        result = process_session(self.db, second["id"])
        self.assertEqual(result["context_snapshot"]["recent_sessions"][0]["id"], first["id"])
        self.assertTrue(result["context_snapshot"]["memory"])
        self.assertEqual(result["context_snapshot"]["behavioral_evidence"][0]["status"], "todo")
        self.assertIn("2026-09-04", result["ai_response"]["changed"])
        older = self.session("older", date="2026-09-03")
        self.assertEqual(self.db.context(older), {"recent_sessions": [], "memory": [], "behavioral_evidence": []})

    def test_context_carries_classified_evidence_and_behavioral_status(self):
        first = self.session(
            "evidence-1",
            raw_brain_dump=(
                "I decided BUILD is the priority. I did not build anything today. "
                "A customer said they did not understand the positioning."
            ),
            networking_input="",
        )
        process_session(self.db, first["id"])
        second = self.session("evidence-2", date="2026-09-05", raw_brain_dump="I want to test the positioning with one person.")
        context = self.db.context(second)
        self.assertEqual(context["recent_sessions"][0]["id"], first["id"])
        self.assertEqual(context["behavioral_evidence"][0]["status"], "todo")
        external = next(item for item in context["memory"] if item["evidence_type"] == "external_evidence")
        self.assertEqual(external["session_id"], first["id"])
        self.assertIn("customer said", external["quote"])
        decision = next(item for item in context["memory"] if item["evidence_type"] == "decision")
        self.assertIn("BUILD is the priority", decision["text"])

    def test_reprocessing_is_idempotent(self):
        saved = self.session()
        first = process_session(self.db, saved["id"])
        second = process_session(self.db, saved["id"])
        self.assertEqual(first["posts"], second["posts"])
        self.assertEqual(first["build_action"], second["build_action"])
        self.assertEqual(len(second["memory_updates"]), len(first["memory_updates"]))

    def test_clear_gate_continues_directly_through_final_processing(self):
        saved = self.session("clear-gate", networking_input="")
        generated = self.grounded_result(saved["raw_brain_dump"])
        gate_usage = {"model": "gpt-5.6-terra", "input_tokens": 10, "output_tokens": 5, "total_tokens": 15, "estimated_cost_usd": 0.00008}
        final_usage = {"model": "gpt-5.6-terra", "input_tokens": 100, "output_tokens": 50, "total_tokens": 150, "estimated_cost_usd": 0.0008}
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(PROCESS_GATE, gate_usage)
        ) as gate, patch("src.processing.call_openai", return_value=(generated, final_usage)) as final:
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["clarification"]["status"], "not_needed")
        self.assertIsNone(result["clarification"]["question"])
        self.assertEqual(result["ai_response"], generated["reflection"])
        self.assertEqual(result["api_usage"]["total_tokens"], 165)
        self.assertTrue(all(post["source_kind"] == "raw_session" for post in result["posts"]))
        self.assertTrue(all(fact["source_kind"] == "raw_session" for fact in result["memory_updates"]))
        gate.assert_called_once()
        final.assert_called_once()

    def test_ambiguous_gate_stops_before_final_outputs_and_asks_one_question(self):
        saved = self.session("ambiguous-gate", networking_input="")
        gate = {
            "decision": "clarify", "summary": "You want to improve onboarding, but the immediate outcome is unclear.",
            "question": "Is the next experiment meant to improve activation or test willingness to pay?",
        }
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(gate, {"total_tokens": 20})
        ), patch("src.processing.call_openai") as final, patch("src.processing.discover_new_people") as people:
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["status"], "clarifying")
        self.assertEqual(result["clarification"]["status"], "awaiting_answer")
        self.assertEqual(result["clarification"]["summary"], gate["summary"])
        self.assertEqual(result["clarification"]["question"], gate["question"])
        self.assertEqual(result["posts"], [])
        self.assertIsNone(result["ai_response"])
        self.assertIsNone(result["build_action"])
        final.assert_not_called()
        people.assert_not_called()

    def test_clarification_answer_is_exact_and_resumes_with_two_user_sources(self):
        saved = self.session("clarification-resume", networking_input="")
        gate = {"decision": "clarify", "summary": "The offer is undecided.", "question": "Which offer will you test first?"}
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(gate, {"total_tokens": 10})
        ):
            process_session(self.db, saved["id"])
        answer = "  I will test a paid onboarding audit with one founder.  "
        answered = self.db.answer_clarification(saved["id"], answer)
        self.assertEqual(answered["raw_brain_dump"], saved["raw_brain_dump"])
        self.assertEqual(answered["clarification"]["answer"], answer)
        generated = self.grounded_result(answer)

        def final(session, candidates, context):
            self.assertEqual(session["raw_brain_dump"], saved["raw_brain_dump"])
            self.assertEqual(session["clarification"]["answer"], answer)
            return generated, {"total_tokens": 100}

        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate"
        ) as gate_call, patch("src.processing.call_openai", side_effect=final):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["clarification"]["status"], "answered")
        self.assertTrue(all(post["source_kind"] == "clarification" for post in result["posts"]))
        self.assertTrue(all(fact["source_kind"] == "clarification" for fact in result["memory_updates"]))
        gate_call.assert_not_called()

    def test_live_gate_answer_continue_keeps_final_output_when_one_memory_category_is_invalid(self):
        saved = self.session(
            "live-gate-answer-continue", networking_input="",
            raw_brain_dump="I can either sell a paid onboarding audit or publish content, but I cannot choose.",
        )
        gate = {
            "decision": "clarify", "summary": "The immediate revenue path is unresolved.",
            "question": "Which path will you prioritize this month?",
        }
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(gate, {"total_tokens": 10})
        ):
            pending = process_session(self.db, saved["id"])
        self.assertEqual(pending["status"], "clarifying")
        answer = "My priority is making the first real money from ACC as soon as possible."
        self.db.answer_clarification(saved["id"], answer)
        generated = self.grounded_result(answer)
        generated["reflection"]["headline"] = "Payment evidence is the immediate priority."
        generated["build_action"] = {
            "action": "Send a paid onboarding-audit offer to five founders.",
            "reasoning": "Direct offers test whether somebody will pay.",
            "done_when": "Five offers and every response are recorded.",
        }
        generated["memory"] = [
            {"kind": "business", "category": "goals", "evidence_type": "stated_goal",
             "text": "This invalid item must not discard the live result.", "source_quote": answer},
            {"kind": "business", "category": "decisions", "evidence_type": "decision",
             "text": "The user prioritizes direct payment evidence.", "source_quote": answer},
        ]
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate"
        ) as gate_call, patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ) as send:
            result = process_session(self.db, saved["id"])
        payload = json.loads(send.call_args.args[0].data)
        final_input = json.loads(payload["input"][1]["content"])
        self.assertEqual(final_input["raw_brain_dump"], saved["raw_brain_dump"])
        self.assertEqual(final_input["clarification"], {"question": gate["question"], "answer": answer})
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["ai_response"]["headline"], generated["reflection"]["headline"])
        self.assertEqual(result["build_action"]["action"], generated["build_action"]["action"])
        self.assertEqual([fact["text"] for fact in result["memory_updates"]], ["The user prioritizes direct payment evidence."])
        self.assertIsNone(result["rejected_live_output"])
        gate_call.assert_not_called()

    def test_preliminary_summary_and_unrelated_quotes_cannot_become_evidence(self):
        saved = self.session("clarification-provenance", networking_input="")
        gate = {"decision": "clarify", "summary": "ACC thinks a paid offer matters.", "question": "Which offer will you test?"}
        self.db.save_clarification_gate(saved["id"], gate)
        self.db.answer_clarification(saved["id"], "I will test an onboarding audit.")
        session = self.db.get_session(saved["id"])
        for quote in [gate["summary"], "A customer paid me ten thousand dollars."]:
            with self.subTest(quote=quote):
                result = self.grounded_result(session["raw_brain_dump"])
                result["memory"][0]["source_quote"] = quote
                with self.assertRaises(ValidationError) as error:
                    validate_result(result, session, [])
                self.assertEqual(error.exception.diagnostic["rule"], "memory_quote_grounding")

    def test_gate_failure_fails_open_to_live_final_processing(self):
        saved = self.session("gate-fails-open", networking_input="")
        generated = self.grounded_result(saved["raw_brain_dump"])
        failure = LiveRequestError("Gate unavailable.", {"total_tokens": 9}, {"rule": "gate_network", "path": "gate"})
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", side_effect=failure
        ), patch("src.processing.call_openai", return_value=(generated, {"total_tokens": 100})) as final:
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["api_usage"]["total_tokens"], 109)
        self.assertEqual(result["clarification"]["status"], "not_needed")
        self.assertEqual(result["clarification"]["diagnostic"]["rule"], "gate_network")
        final.assert_called_once()

    def test_clarification_is_race_safe_and_people_waits_for_completion(self):
        saved = self.session("clarification-race", networking_input="")
        gate = {"decision": "clarify", "summary": "The target customer is unclear.", "question": "Which customer will you test with first?"}
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(gate, None)
        ) as gate_call, patch("src.processing.discover_new_people") as people:
            first = process_session(self.db, saved["id"])
            second = process_session(self.db, saved["id"])
        self.assertEqual(first["status"], "clarifying")
        self.assertEqual(second["status"], "clarifying")
        gate_call.assert_called_once()
        people.assert_not_called()
        self.db.answer_clarification(saved["id"], "I will test with solo founders.")
        with self.assertRaises(ValueError):
            self.db.answer_clarification(saved["id"], "A second answer must not overwrite the first.")
        generated = self.grounded_result(saved["raw_brain_dump"])
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_openai", return_value=(generated, None)
        ), patch("src.processing.discover_new_people", side_effect=SocialDiscoveryError("fixture unavailable")) as people:
            completed = process_session(self.db, saved["id"])
        self.assertEqual(completed["status"], "complete")
        people.assert_called_once()

    def test_completed_history_and_offline_mode_skip_the_gate(self):
        completed = process_session(self.db, self.session("historic-complete", networking_input="")["id"])
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_understanding_gate") as gate:
            unchanged = process_session(self.db, completed["id"])
        self.assertEqual(unchanged["status"], "complete")
        gate.assert_not_called()
        offline = self.session("offline-direct", networking_input="")
        with patch("src.processing.call_understanding_gate") as gate:
            result = process_session(self.db, offline["id"])
        self.assertEqual(result["mode"], "offline")
        self.assertIsNone(result["clarification"])
        gate.assert_not_called()

    def test_gate_prompt_requires_a_high_threshold_and_one_question(self):
        self.assertIn("Clarification is the exception", UNDERSTANDING_GATE_PROMPT)
        self.assertIn("When uncertain, return process", UNDERSTANDING_GATE_PROMPT)
        self.assertIn("Ask no more than one question", UNDERSTANDING_GATE_PROMPT)
        self.assertIn("Do not force a business framing", UNDERSTANDING_GATE_PROMPT)

    def test_user_facing_prompts_share_the_human_language_contract(self):
        for prompt in (UNDERSTANDING_GATE_PROMPT, CONVERSATION_PROMPT, LEARN_PROMPT, SYSTEM_PROMPT):
            self.assertIn(ACC_HUMAN_LANGUAGE_CONTRACT, prompt)
        self.assertIn(GATE_LANGUAGE_EXTENSION, UNDERSTANDING_GATE_PROMPT)
        self.assertIn(CONVERSATION_LANGUAGE_EXTENSION, CONVERSATION_PROMPT)
        self.assertIn(LEARN_LANGUAGE_EXTENSION, LEARN_PROMPT)
        self.assertIn(FINAL_OUTPUT_LANGUAGE_EXTENSION, SYSTEM_PROMPT)
        self.assertIn(POST_LANGUAGE_EXTENSION, SYSTEM_PROMPT)

    def test_human_language_contract_discourages_stock_ai_language_without_forbidding_reasoning(self):
        self.assertIn("ordinary, concrete language", ACC_HUMAN_LANGUAGE_CONTRACT)
        self.assertIn('"not X, but Y"', ACC_HUMAN_LANGUAGE_CONTRACT)
        self.assertIn("Add a relevant connection, history, contradiction", ACC_HUMAN_LANGUAGE_CONTRACT)
        self.assertIn("Do not manufacture certainty", ACC_HUMAN_LANGUAGE_CONTRACT)
        self.assertIn("leave the user room to decide", ACC_HUMAN_LANGUAGE_CONTRACT)

    def test_api_failure_produces_labeled_fallback_and_keeps_raw(self):
        saved = self.session()
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch("src.processing.call_openai", side_effect=RuntimeError("AI could not be reached.")):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "offline")
        self.assertIn("AI could not be reached", result["notice"])
        self.assertEqual(result["raw_brain_dump"], SAMPLE["raw_brain_dump"])

    def test_charged_provider_response_usage_survives_fallback(self):
        saved = self.session()
        usage = {"model": "gpt-5.6-terra", "input_tokens": 100, "cached_input_tokens": 20,
                 "cache_write_tokens": 0, "output_tokens": 50, "reasoning_tokens": 15,
                 "total_tokens": 150, "estimated_cost_usd": 0.000696}
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch("src.processing.call_openai", side_effect=LiveRequestError("AI output failed checks.", usage)):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "offline")
        self.assertEqual(result["api_usage"], usage)

    def test_live_validation_diagnostic_identifies_the_exact_grounding_rule(self):
        saved = self.session("diagnostic-live-request")
        candidates = parse_candidates(saved["networking_input"])
        generated = offline_result(saved, candidates, self.db.context(saved))
        generated["reflection"]["headline"] = "Rejected provider response marker."
        generated["posts"][1]["source_quote"] = "This sentence was not in the original session."
        rejected_output = json.dumps(generated)
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": rejected_output}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "offline")
        self.assertEqual(result["validation_diagnostic"]["rule"], "post_quote_grounding")
        self.assertEqual(result["validation_diagnostic"]["path"], "result.posts[1].source_quote")
        self.assertIn("complete canonicalized quote", result["notice"])
        self.assertEqual(result["api_usage"]["total_tokens"], 150)
        self.assertEqual(result["rejected_live_output"], rejected_output)
        self.assertNotEqual(result["ai_response"]["headline"], "Rejected provider response marker.")
        self.assertEqual(len(result["posts"]), 3)
        self.assertNotEqual(result["posts"][1]["source_quote"], "This sentence was not in the original session.")
        self.assertEqual(Database(self.db.path).get_session(saved["id"])["rejected_live_output"], rejected_output)

    def test_overlong_live_post_is_replaced_without_discarding_valid_live_result(self):
        saved = self.session("overlong-live-post")
        candidates = parse_candidates(saved["networking_input"])
        generated = offline_result(saved, candidates, self.db.context(saved))
        generated["reflection"]["headline"] = "Live reflection remains intact."
        generated["build_action"] = {
            "action": "Test one live action.", "reasoning": "This is the live BUILD output.",
            "done_when": "One observable result is recorded.",
        }
        valid_posts = copy.deepcopy(generated["posts"])
        generated["posts"][1]["text"] = "a" * 281
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["ai_response"]["headline"], "Live reflection remains intact.")
        self.assertEqual(result["build_action"]["action"], "Test one live action.")
        self.assertEqual(result["posts"][0]["text"], valid_posts[0]["text"])
        self.assertEqual(result["posts"][2]["text"], valid_posts[2]["text"])
        self.assertTrue(all(x_length(post["text"]) <= 280 for post in result["posts"]))
        self.assertIn("Local length-safe fallback", result["posts"][1]["rationale"])
        self.assertIsNone(result["rejected_live_output"])

    def test_overlong_post_recovery_stays_local_when_offline_candidate_builder_fails(self):
        saved = self.session("overlong-local-recovery")
        candidates = parse_candidates(saved["networking_input"])
        generated = offline_result(saved, candidates, self.db.context(saved))
        generated["reflection"]["headline"] = "Keep this live reflection."
        generated["build_action"] = {
            "action": "Keep this live action.", "reasoning": "The response remains usable.",
            "done_when": "The action is recorded.",
        }
        generated["posts"][0]["text"] = "a" * 281
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ), patch("src.processing.offline_result", side_effect=RuntimeError("offline builder unavailable")):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["ai_response"]["headline"], "Keep this live reflection.")
        self.assertEqual(result["build_action"]["action"], "Keep this live action.")
        self.assertTrue(all(x_length(post["text"]) <= 280 for post in result["posts"]))
        self.assertIn("Local length-safe fallback", result["posts"][0]["rationale"])

    def test_memory_quote_casing_is_repaired_without_discarding_live_result(self):
        raw = "You can build a community, but apart from that, how does it help me with the product?"
        saved = self.session("memory-casing-repair", raw_brain_dump=raw, networking_input="")
        generated = offline_result(saved, [], self.db.context(saved))
        generated["reflection"]["headline"] = "Keep this live reflection."
        generated["build_action"] = {
            "action": "Keep this live action.", "reasoning": "The response remains usable.",
            "done_when": "The action is recorded.",
        }
        generated["memory"] = [
            {"kind": "business", "category": "open questions", "evidence_type": "internal_belief",
             "text": "The product value remains an open question.",
             "source_quote": "But apart from that, how does it help me with the product?"},
            {"kind": "business", "category": "market observations", "evidence_type": "observation",
             "text": "A community can be built.", "source_quote": "You can build a community"},
        ]
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ):
            result = process_session(self.db, saved["id"])
        facts = {fact["text"]: fact for fact in result["memory_updates"]}
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["ai_response"]["headline"], "Keep this live reflection.")
        self.assertEqual(result["build_action"]["action"], "Keep this live action.")
        self.assertEqual(len(result["posts"]), 3)
        self.assertEqual(len(facts), 2)
        self.assertEqual(facts["The product value remains an open question."]["quote"], "but apart from that, how does it help me with the product?")
        self.assertEqual(facts["A community can be built."]["quote"], "You can build a community")

    def test_unrepairable_memory_quote_is_dropped_without_discarding_live_result(self):
        raw = "Today I wrote down one product question."
        saved = self.session("memory-quote-drop", raw_brain_dump=raw, networking_input="")
        generated = offline_result(saved, [], self.db.context(saved))
        generated["reflection"]["headline"] = "Keep this live reflection."
        generated["build_action"] = {
            "action": "Keep this live action.", "reasoning": "The response remains usable.",
            "done_when": "The action is recorded.",
        }
        generated["memory"] = [
            {"kind": "business", "category": "open questions", "evidence_type": "internal_belief",
             "text": "One product question was recorded.", "source_quote": "one product question"},
            {"kind": "business", "category": "open questions", "evidence_type": "internal_belief",
             "text": "A prior-session claim must not be accepted.", "source_quote": "A prior session said this."},
        ]
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["ai_response"]["headline"], "Keep this live reflection.")
        self.assertEqual(result["build_action"]["action"], "Keep this live action.")
        self.assertEqual(len(result["posts"]), 3)
        self.assertEqual([fact["text"] for fact in result["memory_updates"]], ["One product question was recorded."])
        self.assertEqual(result["memory_updates"][0]["quote"], "one product question")

    def test_ambiguous_memory_quote_casing_is_dropped_without_choosing_a_source(self):
        raw = "The phrase starts here. The phrase starts there."
        saved = self.session("ambiguous-memory-quote", raw_brain_dump=raw, networking_input="")
        generated = offline_result(saved, [], self.db.context(saved))
        generated["memory"] = [
            {"kind": "business", "category": "open questions", "evidence_type": "internal_belief",
             "text": "The exact first sentence remains valid.", "source_quote": "The phrase starts here."},
            {"kind": "business", "category": "open questions", "evidence_type": "internal_belief",
             "text": "An ambiguous casing repair must not select a source.", "source_quote": "the phrase starts"},
        ]
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual([fact["text"] for fact in result["memory_updates"]], ["The exact first sentence remains valid."])

    def test_prompt_requires_contiguous_quotes_without_invented_terminal_punctuation(self):
        self.assertIn("contiguous source span", SYSTEM_PROMPT)
        self.assertIn("Do not paraphrase, rewrite, combine separate spans", SYSTEM_PROMPT)
        self.assertIn("never return 'emotional stuff.' merely", SYSTEM_PROMPT)
        self.assertIn("shorten by changing punctuation, or add\nterminal punctuation", SYSTEM_PROMPT)
        self.assertIn("Preserve the source span's original capitalization", SYSTEM_PROMPT)
        self.assertIn("never return 'But apart from that'", SYSTEM_PROMPT)

    def test_prompt_requires_each_post_to_use_the_weighted_x_contract(self):
        self.assertIn("verify every one of\nthe three posts satisfies the stated weighted-X length contract", SYSTEM_PROMPT)
        self.assertIn("Do not rely on ordinary character count", SYSTEM_PROMPT)

    def test_result_transaction_failure_does_not_leave_partial_outputs(self):
        saved = self.session()
        with self.db.connect() as con:
            con.execute("CREATE TRIGGER fail_action BEFORE INSERT ON daily_build_actions BEGIN SELECT RAISE(ABORT,'test failure'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            process_session(self.db, saved["id"])
        result = self.db.get_session(saved["id"])
        self.assertEqual(result["status"], "saved")
        self.assertEqual(result["raw_brain_dump"], SAMPLE["raw_brain_dump"])
        self.assertEqual(result["posts"], [])
        self.assertEqual(result["network"], [])
        self.assertIsNone(result["ai_response"])

    def test_network_missing_duplicates_and_follower_counts(self):
        raw = "Name | handle | follower count | description\nAlex | @alex | 1.2k | product builder | user feedback | replies weekly\nDuplicate | https://x.com/alex | 1200\nSam | @sam | unknown"
        candidates = parse_candidates(raw)
        self.assertEqual(len(candidates), 2)
        self.assertEqual(candidates[0]["followers"], 1200)
        self.assertIsNone(candidates[1]["followers"])
        self.assertEqual(candidates[0]["profile_url"], "https://x.com/alex")
        for network_input, expected in [("", 0), (raw, 2)]:
            result = process_session(self.db, self.session(f"net-{expected}", networking_input=network_input)["id"])
            self.assertEqual(sum(n["selected"] for n in result["network"]), expected)

    def test_fixture_people_workflow_uses_dans_newest_post_and_one_thoughtful_commenter(self):
        saved = self.session(
            "fixture-discovery", networking_input="",
            raw_brain_dump="I am building Action Creates Clarity and need customer feedback on onboarding for product builders.",
        )
        with patch.dict(os.environ, {"ACC_SOCIAL_PROVIDER": "fixture"}):
            result = process_session(self.db, saved["id"])
        people = [item for item in result["network"] if item["origin"] == "discovery"]
        self.assertEqual(result["people_status"], "fixture")
        self.assertEqual(len(people), 1)
        item = people[0]
        account, assessment = item["supplied_data"], item["assessment"]
        flow = assessment["people_workflow"]
        self.assertEqual(account["handle"], "@RinaNotes")  # Short bio, low follower count.
        self.assertEqual(flow["anchor"]["post"]["provider_post_id"], "fixture-dan-newest")
        self.assertEqual(flow["comment"]["provider_comment_id"], "fixture-comment-thoughtful-1")
        self.assertIn("I use planning", flow["comment"]["text"])
        self.assertIn("specific thought", assessment["why_this_person"])
        self.assertEqual(len(account["posts"]), 2)  # Replies are not shown as profile posts.
        self.assertTrue(all("fixture" in post["provider_post_id"] for post in account["posts"]))

    def test_fixture_discovery_excludes_prior_recommendations_and_interactions(self):
        raw = "I need customer feedback for my product onboarding and a user test."
        first = self.session("fixture-first", date="2026-09-14", networking_input="", raw_brain_dump=raw)
        with patch.dict(os.environ, {"ACC_SOCIAL_PROVIDER": "fixture"}):
            first_result = process_session(self.db, first["id"])
            first_handles = {item["supplied_data"]["handle"] for item in first_result["network"]}
            second = self.session("fixture-second", date="2026-09-15", networking_input="", raw_brain_dump=raw)
            second_result = process_session(self.db, second["id"])
        second_handles = {item["supplied_data"]["handle"] for item in second_result["network"]}
        self.assertFalse(first_handles & second_handles)
        self.assertNotIn("@RinaNotes", second_handles)

    def test_fixture_discovery_uses_cache_for_profiles_and_posts(self):
        saved = self.session("fixture-cache", networking_input="", raw_brain_dump="I need product feedback and onboarding evidence.")
        provider = FixtureSocialProvider()
        context = {"recent_sessions": [], "memory": [{"kind": "business", "text": "customer feedback for product onboarding"}], "behavioral_evidence": []}
        first = discover_new_people(self.db, saved, context, provider)
        first_calls = dict(provider.calls)
        second = discover_new_people(self.db, saved, context, provider)
        self.assertEqual(len(first.recommendations), 1)
        self.assertEqual(len(second.recommendations), 1)
        self.assertEqual(provider.calls["seed"], first_calls["seed"])
        self.assertEqual(provider.calls["accounts"], first_calls["accounts"])
        self.assertEqual(provider.calls["posts"], first_calls["posts"])
        self.assertEqual(provider.calls["comments"], first_calls["comments"])

    def test_people_progress_is_user_reported_and_opening_x_is_not_progress(self):
        saved = self.session("fixture-progress", networking_input="")
        with patch.dict(os.environ, {"ACC_SOCIAL_PROVIDER": "fixture"}):
            result = process_session(self.db, saved["id"])
        candidate = result["network"][0]
        self.assertEqual(candidate["progress"]["replied_to_anchor"], 0)
        progress = self.db.update_people_progress(candidate["id"], "replied_to_commenter", True)
        self.assertEqual(progress["replied_to_commenter"], 1)
        reread = self.db.get_session(saved["id"])["network"][0]
        self.assertEqual(reread["progress"]["replied_to_commenter"], 1)
        with self.db.connect() as con:
            state = con.execute("SELECT relationship_state,last_interaction FROM network_person_state WHERE handle_key='rinanotes'").fetchone()
        self.assertEqual(state["relationship_state"], "engaged")
        self.assertIsNotNone(state["last_interaction"])

    def test_people_tries_the_next_recent_dan_post_only_when_the_newest_has_no_substantive_comment(self):
        provider = FixtureSocialProvider()
        thoughtful = provider.data["people_workflow"]["comments"]["fixture-dan-newest"][2]
        provider.data["people_workflow"]["comments"]["fixture-dan-newest"] = [
            provider.data["people_workflow"]["comments"]["fixture-dan-newest"][0]
        ]
        provider.data["people_workflow"]["comments"]["fixture-dan-next"] = [
            thoughtful
        ]
        saved = self.session("fixture-next-post", networking_input="")
        outcome = discover_new_people(self.db, saved, {"memory": []}, provider)
        flow = outcome.recommendations[0]["assessment"]["people_workflow"]
        self.assertEqual(flow["anchor"]["post"]["provider_post_id"], "fixture-dan-next")
        self.assertEqual(provider.calls["comments"], 2)

    def test_people_keeps_a_real_comment_when_candidate_recent_posts_are_unavailable(self):
        class CandidatePostsFail(FixtureSocialProvider):
            def get_recent_posts(self, account_ids, limit_per_account):
                if account_ids == ["fixture-comment-thoughtful"]:
                    raise SocialDiscoveryError("fixture candidate timeline unavailable")
                return super().get_recent_posts(account_ids, limit_per_account)

        saved = self.session("fixture-profile-fallback", networking_input="")
        outcome = discover_new_people(self.db, saved, {"memory": []}, CandidatePostsFail())
        self.assertEqual(outcome.status, "fixture")
        self.assertEqual(len(outcome.recommendations), 1)
        flow = outcome.recommendations[0]["assessment"]["people_workflow"]
        self.assertEqual(flow["recent_posts_status"], "unavailable")
        self.assertTrue(outcome.diagnostic["partial_candidate_coverage"])

    def test_anchor_discovery_uses_commenter_pool_and_rejects_generic_accounts(self):
        saved = self.session(
            "anchor-discovery", networking_input="",
            raw_brain_dump="I need customer validation and revenue evidence for my software product offer.",
        )
        provider = AnchorFixtureProvider()
        context = {"memory": [{"kind": "business", "text": "I am building a software product and testing customer offers."}]}
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne,@AnchorTwo",
            "ACC_SOCIAL_ANCHOR_LIMIT": "2",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "6",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "6",
        }
        with patch.dict(os.environ, settings):
            first = discover_new_people(self.db, saved, context, provider)
            first_calls = dict(provider.calls)
            second = discover_new_people(self.db, saved, context, provider)
        self.assertEqual(first.status, "ready")
        self.assertEqual(len(first.recommendations), 5)
        self.assertEqual({item["account"]["handle"] for item in first.recommendations}, {f"@Builder{index}" for index in range(1, 6)})
        self.assertTrue(all(item["assessment"]["found_through"]["anchor_handle"] in {"@AnchorOne", "@AnchorTwo"} for item in first.recommendations))
        self.assertTrue(all("business evidence" in item["assessment"]["why_you"] for item in first.recommendations))
        self.assertEqual(first.diagnostic["unique_commenters"], 6)
        self.assertEqual(first.diagnostic["unique_candidates"], 5)
        self.assertEqual(first.diagnostic["profiles_enriched"], 5)
        self.assertEqual(first.diagnostic["candidate_timelines_inspected"], 5)
        self.assertEqual(first.diagnostic["business_qualified_candidates"], 5)
        self.assertEqual(first.diagnostic["recommendations"], 5)
        self.assertEqual(provider.calls["comments"], first_calls["comments"])
        self.assertEqual(len(second.recommendations), 5)

    def test_anchor_discovery_scans_a_timeline_page_before_selecting_posts(self):
        saved = self.session(
            "anchor-timeline-pool", networking_input="",
            raw_brain_dump="I need customer validation and revenue evidence for my software product offer.",
        )
        provider = AnchorTimelinePoolProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "6",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "6",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "ready")
        self.assertEqual(len(outcome.recommendations), 5)
        self.assertEqual(provider.anchor_post_limits, [20])
        self.assertEqual(provider.comment_post_ids, ["anchor-post-anchor-1"])
        self.assertTrue(all(
            item["assessment"]["found_through"]["anchor_post"]["text"].startswith("A startup product")
            for item in outcome.recommendations
        ))

    def test_anchor_discovery_reports_when_no_eligible_post_prevents_comment_requests(self):
        saved = self.session("stale-anchors", networking_input="", raw_brain_dump="I need a business experiment.")
        provider = StaleAnchorTimelineProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "insufficient")
        self.assertEqual(
            outcome.notice,
            "No usable top-level anchor posts had meaningful reply activity; ACC did not request commenters.",
        )
        self.assertEqual(provider.calls["comments"], 0)

    def test_anchor_post_score_excludes_replies_and_keeps_top_level_business_posts(self):
        fetched_at = datetime.now(timezone.utc).isoformat()
        reply = RecentPost(
            provider="test", provider_post_id="reply", provider_account_id="anchor",
            text="A startup product needs customer validation.", published_at=fetched_at,
            url="https://x.com/anchor/status/reply", fetched_at=fetched_at,
            source_payload={"data": {"in_reply_to_status_id_str": "parent", "reply_count": 99}},
        )
        top_level = RecentPost(
            provider="test", provider_post_id="top-level", provider_account_id="anchor",
            text="A startup product needs customer validation.", published_at=fetched_at,
            url="https://x.com/anchor/status/top-level", fetched_at=fetched_at,
            source_payload={"data": {"reply_count": 20}},
        )

        self.assertIsNone(_anchor_post_score(reply, {}, datetime.now(timezone.utc)))
        self.assertIsNotNone(_anchor_post_score(top_level, {}, datetime.now(timezone.utc)))

    def test_anchor_post_scoring_uses_topic_as_a_boost_not_a_gate(self):
        fetched_at = datetime.now(timezone.utc).isoformat()
        generic = RecentPost(
            provider="test", provider_post_id="generic", provider_account_id="anchor",
            text="Writing clearly makes you more useful to people around you.", published_at=fetched_at,
            url="https://x.com/anchor/status/generic", fetched_at=fetched_at,
            source_payload={"data": {"reply_count": 80}},
        )
        topical = RecentPost(
            provider="test", provider_post_id="topical", provider_account_id="anchor",
            text="A founder can validate a SaaS product with customers before changing the offer.", published_at=fetched_at,
            url="https://x.com/anchor/status/topical", fetched_at=fetched_at,
            source_payload={"data": {"reply_count": 80}},
        )

        generic_score = _anchor_post_score(generic, {}, datetime.now(timezone.utc))
        topical_score = _anchor_post_score(topical, {}, datetime.now(timezone.utc))
        self.assertIsNotNone(generic_score)
        self.assertGreater(topical_score, generic_score)

    def test_anchor_post_scoring_rejects_reposts_and_url_only_posts_but_allows_older_useful_posts(self):
        now = datetime.now(timezone.utc)
        older_useful = RecentPost(
            provider="test", provider_post_id="older", provider_account_id="anchor",
            text="The best work comes from solving problems you care about.", published_at=(now - timedelta(days=45)).isoformat(),
            url="https://x.com/anchor/status/older", fetched_at=now.isoformat(), source_payload={"data": {"reply_count": 80}},
        )
        repost = RecentPost(
            provider="test", provider_post_id="repost", provider_account_id="anchor",
            text="A founder can validate a product.", published_at=now.isoformat(),
            url="https://x.com/anchor/status/repost", fetched_at=now.isoformat(),
            source_payload={"data": {"reply_count": 500, "retweeted_status": {"id": "original"}}},
        )
        url_only = RecentPost(
            provider="test", provider_post_id="url", provider_account_id="anchor",
            text="https://t.co/example", published_at=now.isoformat(),
            url="https://x.com/anchor/status/url", fetched_at=now.isoformat(), source_payload={"data": {"reply_count": 500}},
        )

        self.assertIsNotNone(_anchor_post_score(older_useful, {}, now))
        self.assertIsNone(_anchor_post_score(repost, {}, now))
        self.assertIsNone(_anchor_post_score(url_only, {}, now))

    def test_anchor_discovery_skips_higher_scoring_reply_and_never_requests_its_comments(self):
        saved = self.session("reply-anchor", networking_input="", raw_brain_dump="I need product validation.")
        provider = ReplyRankingAnchorProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)
        self.db.save_people_discovery(saved["id"], outcome)

        self.assertEqual(outcome.status, "ready")
        self.assertEqual(provider.comment_post_ids, ["anchor-post-anchor-1"])
        self.assertNotIn("reply-anchor-1", provider.comment_post_ids)
        self.assertEqual(business_evidence("Writing clearly makes you more useful to people around you."), {})
        anchor_diagnostic = outcome.diagnostic["anchors"][0]
        self.assertEqual(anchor_diagnostic["reply_posts_excluded"], 1)
        self.assertEqual(anchor_diagnostic["selected_posts"][0]["id"], "anchor-post-anchor-1")

    def test_anchor_discovery_excludes_reposts_without_stopping_the_next_anchor(self):
        saved = self.session("repost-anchor", networking_input="", raw_brain_dump="I need product validation.")
        provider = RepostTimelineAnchorProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne,@AnchorTwo",
            "ACC_SOCIAL_ANCHOR_LIMIT": "2",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "ready")
        self.assertEqual(len(outcome.diagnostic["anchors"]), 2)
        self.assertTrue(all(anchor["reposts_excluded"] == 1 for anchor in outcome.diagnostic["anchors"]))
        self.assertTrue(all(
            anchor["selected_posts"][0]["id"].startswith("anchor-post-")
            for anchor in outcome.diagnostic["anchors"]
        ))

    def test_anchor_provider_failure_keeps_prior_anchor_candidates_and_persists_partial_coverage(self):
        saved = self.session("anchor-runtime", networking_input="", raw_brain_dump="I need product validation.")
        provider = ProviderFailureAfterFirstAnchor()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne,@AnchorTwo",
            "ACC_SOCIAL_ANCHOR_LIMIT": "2",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)
            self.db.save_people_discovery(saved["id"], outcome)

        self.assertEqual(outcome.status, "ready")
        self.assertEqual(len(outcome.recommendations), 5)
        diagnostic = self.db.get_session(saved["id"])["social_discovery_diagnostic"]
        self.assertTrue(diagnostic["partial_anchor_coverage"])
        self.assertEqual(diagnostic["successful_anchors"], 1)
        self.assertEqual(diagnostic["failed_anchors"], 1)
        self.assertEqual(diagnostic["anchors"][0]["handle"], "@AnchorOne")
        self.assertEqual(diagnostic["anchors"][0]["outcome"], "success")
        self.assertEqual(diagnostic["anchors"][0]["selected_posts"][0]["comments"]["accepted_direct_comments"], 6)
        self.assertEqual(diagnostic["anchors"][1]["outcome"], "failed")
        self.assertEqual(diagnostic["anchors"][1]["failure"]["kind"], "provider_error")
        self.assertEqual(diagnostic["anchors"][1]["failure"]["stage"], "anchor_profile")
        self.assertEqual(diagnostic["anchors"][1]["failure"]["exception_type"], "SocialDiscoveryError")
        self.assertNotIn("source_payload", json.dumps(diagnostic))

    def test_partial_anchor_failure_with_no_qualified_commenters_is_insufficient_not_unavailable(self):
        saved = self.session("partial-noise", networking_input="", raw_brain_dump="I need product validation.")
        provider = OnlyNoiseAfterFirstAnchorProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne,@AnchorTwo",
            "ACC_SOCIAL_ANCHOR_LIMIT": "2",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "insufficient")
        self.assertEqual(outcome.diagnostic["successful_anchors"], 1)
        self.assertEqual(outcome.diagnostic["failed_anchors"], 1)
        self.assertTrue(outcome.diagnostic["partial_anchor_coverage"])
        self.assertIn("partial trusted-anchor coverage", outcome.notice)

    def test_all_anchor_failures_return_unavailable_with_per_anchor_diagnostics(self):
        saved = self.session("all-anchor-failures", networking_input="", raw_brain_dump="I need product validation.")
        provider = AllAnchorsFailProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne,@AnchorTwo",
            "ACC_SOCIAL_ANCHOR_LIMIT": "2",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "unavailable")
        self.assertEqual(outcome.diagnostic["successful_anchors"], 0)
        self.assertEqual(outcome.diagnostic["failed_anchors"], 2)
        self.assertTrue(all(anchor["failure"]["kind"] == "provider_error" for anchor in outcome.diagnostic["anchors"]))

    def test_candidate_profile_batch_failure_falls_back_after_anchor_failure(self):
        """Test 5 regression: Dan-like evidence survives both later provider failures."""
        saved = self.session("candidate-batch-failure", networking_input="", raw_brain_dump="I need product validation.")
        provider = BatchProfileFailureAfterFirstAnchorProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne,@AnchorTwo",
            "ACC_SOCIAL_ANCHOR_LIMIT": "2",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)
        self.db.save_people_discovery(saved["id"], outcome)

        self.assertEqual(outcome.status, "ready")
        self.assertEqual(len(outcome.recommendations), 5)
        self.assertEqual(outcome.diagnostic["successful_anchors"], 1)
        self.assertEqual(outcome.diagnostic["failed_anchors"], 1)
        self.assertEqual(outcome.diagnostic["candidate_profile_enrichment"]["batch"]["outcome"], "failed")
        self.assertEqual(len(outcome.diagnostic["candidate_profile_enrichment"]["succeeded"]), 5)
        self.assertTrue(outcome.diagnostic["partial_anchor_coverage"])
        self.assertFalse(outcome.diagnostic["partial_candidate_coverage"])
        self.assertTrue(all(len(batch) == 1 for batch in provider.profile_batches[1:]))
        persisted = self.db.get_session(saved["id"])["social_discovery_diagnostic"]
        self.assertEqual(persisted["candidate_profile_enrichment"]["batch"]["outcome"], "failed")

    def test_one_candidate_profile_failure_is_skipped_while_other_candidates_continue(self):
        saved = self.session("one-profile-failure", networking_input="", raw_brain_dump="I need product validation.")
        provider = OneCandidateProfileFailureProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "insufficient")
        self.assertEqual(len(outcome.recommendations), 4)
        failures = outcome.diagnostic["candidate_profile_enrichment"]["failed"]
        self.assertEqual([(item["handle"], item["stage"]) for item in failures], [("@Builder2", "candidate_profile_enrichment")])
        self.assertTrue(outcome.diagnostic["partial_candidate_coverage"])
        self.assertEqual(outcome.diagnostic["candidate_timelines_inspected"], 4)
        self.assertNotIn("source_payload", json.dumps(outcome.diagnostic))

    def test_one_candidate_timeline_failure_is_skipped_while_other_candidates_continue(self):
        saved = self.session("one-timeline-failure", networking_input="", raw_brain_dump="I need product validation.")
        provider = OneCandidateTimelineFailureProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "insufficient")
        self.assertEqual(len(outcome.recommendations), 4)
        failures = outcome.diagnostic["candidate_timeline_enrichment"]["failed"]
        self.assertEqual([(item["handle"], item["stage"]) for item in failures], [("@Builder2", "candidate_timeline_enrichment")])
        self.assertTrue(outcome.diagnostic["partial_candidate_coverage"])
        self.assertEqual(outcome.diagnostic["candidate_timelines_inspected"], 4)

    def test_all_candidate_profile_failures_are_insufficient_not_unavailable(self):
        saved = self.session("all-profile-failures", networking_input="", raw_brain_dump="I need product validation.")
        provider = AllCandidateProfilesFailProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "insufficient")
        self.assertEqual(outcome.recommendations, [])
        self.assertEqual(outcome.diagnostic["profiles_enriched"], 0)
        self.assertEqual(outcome.diagnostic["candidate_timelines_inspected"], 0)
        self.assertEqual(len(outcome.diagnostic["candidate_profile_enrichment"]["failed"]), 5)

    def test_all_candidate_timeline_failures_are_insufficient_not_unavailable(self):
        saved = self.session("all-timeline-failures", networking_input="", raw_brain_dump="I need product validation.")
        provider = AllCandidateTimelinesFailProvider()
        settings = {
            "ACC_SOCIAL_ANCHORS": "@AnchorOne",
            "ACC_SOCIAL_ANCHOR_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_POST_LIMIT": "1",
            "ACC_SOCIAL_ANCHOR_COMMENT_LIMIT": "20",
            "ACC_SOCIAL_CANDIDATE_LIMIT": "10",
        }
        with patch.dict(os.environ, settings):
            outcome = discover_new_people(self.db, saved, {"memory": []}, provider)

        self.assertEqual(outcome.status, "insufficient")
        self.assertEqual(outcome.recommendations, [])
        self.assertEqual(outcome.diagnostic["candidate_timelines_inspected"], 0)
        self.assertEqual(len(outcome.diagnostic["candidate_timeline_enrichment"]["failed"]), 5)

    def test_anchor_diagnostic_persists_without_provider_payloads(self):
        saved = self.session("anchor-diagnostic", networking_input="", raw_brain_dump="I need product validation.")
        outcome = DiscoveryOutcome(
            "insufficient", "No usable commenters.", [], [],
            {"anchors": [{"handle": "@AnchorOne", "selected_posts": [{"id": "post-1", "url": "https://x.com/AnchorOne/status/post-1", "comments": {"outcome": "not_found", "http_status": 404, "provider_comments_returned": 0, "accepted_direct_comments": 0, "rejected": {}}}]}], "unique_commenters": 0},
        )
        self.db.save_people_discovery(saved["id"], outcome)

        diagnostic = self.db.get_session(saved["id"])["social_discovery_diagnostic"]
        self.assertEqual(diagnostic["anchors"][0]["selected_posts"][0]["comments"]["http_status"], 404)
        self.assertNotIn("source_payload", json.dumps(diagnostic))

    def test_socialdata_path_uses_dan_workflow_without_legacy_anchor_configuration(self):
        class SocialDataFixture(FixtureSocialProvider):
            name = "socialdata"
        saved = self.session("no-socialdata-anchors", networking_input="")
        with patch.dict(os.environ, {"ACC_SOCIAL_ANCHORS": ""}):
            outcome = discover_new_people(self.db, saved, {"memory": []}, SocialDataFixture())
        self.assertEqual(len(outcome.recommendations), 1)
        self.assertEqual(outcome.recommendations[0]["assessment"]["people_workflow"]["anchor"]["account"]["handle"], "@thedankoe")

    def test_generic_overlap_words_are_not_business_evidence(self):
        self.assertEqual(business_evidence("I genuinely built something useful today."), {})
        self.assertIn("product or software", business_evidence("I am a solo founder validating a SaaS product."))

    def test_discovery_queries_combine_today_and_durable_context(self):
        provider = FixtureSocialProvider()
        seed = provider.get_account_by_handle("@VaibhavCreates")
        session = {"raw_brain_dump": "Today I need an onboarding experiment for the product."}
        context = {"memory": [
            {"kind": "business", "text": "Customer feedback is needed for the product onboarding."},
            {"kind": "person", "text": "Writing in public helps clarify experiments."},
        ]}
        queries, current, durable = derive_queries(session, context, seed)
        self.assertTrue(queries)
        self.assertIn("onboarding", current)
        self.assertIn("feedback", durable)
        self.assertIn("onboarding", " ".join(queries))

    def test_people_provider_failure_does_not_change_live_core_result(self):
        saved = self.session("fixture-failure", networking_input="")
        generated = offline_result(saved, [], self.db.context(saved))
        generated["reflection"]["headline"] = "Core live reflection stays intact."
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_understanding_gate", return_value=(PROCESS_GATE, None)
        ), patch(
            "src.processing.call_openai", return_value=(generated, {"total_tokens": 150})
        ), patch("src.processing.discover_new_people", side_effect=SocialDiscoveryError("fixture unavailable")):
            result = process_session(self.db, saved["id"])
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["ai_response"]["headline"], "Core live reflection stays intact.")
        self.assertEqual(result["people_status"], "unavailable")
        self.assertEqual(result["network"], [])

    def test_unexpected_people_failure_is_visible_and_persists_a_sanitized_diagnostic(self):
        saved = self.session("people-runtime-failure", networking_input="")
        trace = DiscoveryTrace(stage="anchor_post_selection", anchor_handle="@AnchorTwo")
        failure = DiscoveryRuntimeError("runtime_error", trace, KeyError("provider payload must not be saved"))
        with patch("src.processing.discover_new_people", side_effect=failure):
            result = process_session(self.db, saved["id"])

        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["people_status"], "error")
        self.assertEqual(result["people_notice"], "People discovery stopped before it finished. Core session results are still available.")
        diagnostic = result["social_discovery_diagnostic"]
        self.assertEqual(diagnostic["failure"]["stage"], "anchor_post_selection")
        self.assertEqual(diagnostic["failure"]["exception_type"], "KeyError")
        self.assertNotIn("provider payload", json.dumps(diagnostic))
        self.assertEqual(result["network"], [])

    def test_legacy_manual_handle_migrates_to_discovery_exclusion(self):
        path = Path(self.temp.name) / "legacy-network.sqlite3"
        con = sqlite3.connect(path)
        try:
            con.execute("CREATE TABLE networking_candidates (id TEXT PRIMARY KEY, session_id TEXT, supplied_data TEXT, selected INTEGER, rank INTEGER, assessment TEXT)")
            con.execute("INSERT INTO networking_candidates VALUES(?,?,?,?,?,?)", ("legacy", "session", json.dumps({"handle": "@MiraBuilds"}), 1, 1, "{}"))
            con.commit()
        finally:
            con.close()
        legacy = Database(path)
        self.assertIn("mirabuilds", legacy.discovery_excluded_handles())

    def test_new_manual_recommendation_is_immediately_excluded_from_discovery(self):
        saved = self.session(
            "manual-exclusion", networking_input="Mira | @MiraBuilds | 2100 | product founder | onboarding | active weekly",
        )
        process_session(self.db, saved["id"])
        self.assertIn("mirabuilds", self.db.discovery_excluded_handles())

    def test_outputs_reject_invented_people_and_unsupported_quotes(self):
        saved = self.session()
        candidates = parse_candidates(saved["networking_input"])
        result = offline_result(saved, candidates, self.db.context(saved))
        for change in [lambda r: r["network"][0].update(candidate_id="invented"),
                       lambda r: r["posts"][0].update(source_quote="I earned a million dollars"),
                       lambda r: r["posts"][0].update(text="界" * 200),
                       lambda r: r["memory"][0].update(source_quote="No source"),
                       lambda r: r["memory"][0].update(evidence_type="asserted_fact"),
                       lambda r: r.update(posts=r["posts"][:2])]:
            malformed = copy.deepcopy(result)
            change(malformed)
            with self.assertRaises(ValueError):
                validate_result(malformed, saved, candidates)

    def test_canonical_quote_grounding_accepts_formatting_equivalents_for_posts_and_memory(self):
        raw = 'He said "move". I replied: don\u2019t wait\u2026\r\nCaf\u00e9    ships now. Plan \u2014 ship.'
        saved = self.session("canonical-quotes", raw_brain_dump=raw, networking_input="")
        variants = [
            'He said \u201cmove\u201d.',  # straight versus curly quotation marks
            "I replied: don't wait...",  # curly versus straight apostrophe and ellipsis form
            'I replied: don\u2019t wait\u2026\nCaf\u00e9 ships now.',  # CRLF/LF and whitespace
            "Cafe\u0301 ships now.",  # decomposed versus composed Unicode
            "I replied:\t don\u2019t wait\u2026  Caf\u00e9 ships now.",  # insignificant whitespace
            "Plan - ship.",  # common dash forms
        ]
        for quote in variants:
            with self.subTest(quote=quote):
                result = self.grounded_result(raw)
                result["posts"][0]["source_quote"] = quote
                result["memory"][0]["source_quote"] = quote
                validate_result(result, saved, [])

    def test_canonical_quote_grounding_rejects_unrelated_post_and_memory_quotes(self):
        saved = self.session("unrelated-quotes", raw_brain_dump="I want to test a clearer onboarding flow.", networking_input="")
        post_result = self.grounded_result(saved["raw_brain_dump"])
        post_result["posts"][0]["source_quote"] = "I closed a million-dollar deal."
        with self.assertRaises(ValidationError) as error:
            validate_result(post_result, saved, [])
        self.assertEqual(error.exception.diagnostic["rule"], "post_quote_grounding")
        memory_result = self.grounded_result(saved["raw_brain_dump"])
        memory_result["memory"][0]["source_quote"] = "I closed a million-dollar deal."
        with self.assertRaises(ValidationError) as error:
            validate_result(memory_result, saved, [])
        self.assertEqual(error.exception.diagnostic["rule"], "memory_quote_grounding")

    def test_weighted_x_length_boundaries_and_disclosed_schema_contract(self):
        saved = self.session("x-length", raw_brain_dump="I want to build a useful test.", networking_input="")
        self.assertNotIn("maxLength", SCHEMA["properties"]["posts"]["items"]["properties"]["text"])
        self.assertIn(X_LENGTH_CONTRACT, SYSTEM_PROMPT)
        for text in ["a" * 280, "\u4e00" * 140, "https://example.com/path " + "a" * 256]:
            with self.subTest(accepted_text=text[:24]):
                result = self.grounded_result(saved["raw_brain_dump"])
                result["posts"][0]["text"] = text
                self.assertEqual(x_length(text), 280)
                validate_schema(result, SCHEMA)
                validate_result(result, saved, [])
        for text in ["a" * 281, "\u4e00" * 141, "https://example.com/path " + "a" * 257]:
            with self.subTest(rejected_text=text[:24]):
                result = self.grounded_result(saved["raw_brain_dump"])
                result["posts"][0]["text"] = text
                self.assertEqual(x_length(text), 281 if text.startswith("http") or text.startswith("a") else 282)
                validate_schema(result, SCHEMA)
                with self.assertRaises(ValidationError) as error:
                    validate_result(result, saved, [])
                self.assertEqual(error.exception.diagnostic["rule"], "post_x_length")

    def test_build_prompt_defines_evidence_action_not_software_and_discourages_vagueness(self):
        build_schema = SCHEMA["properties"]["build_action"]
        self.assertEqual(build_schema["required"], ["action", "reasoning", "done_when"])
        self.assertFalse(build_schema["additionalProperties"])
        self.assertIn("not synonymous with building software", SYSTEM_PROMPT)
        self.assertIn("CURRENT SESSION FIRST", SYSTEM_PROMPT)
        self.assertIn("Do not mechanically\nselect an unfinished historical task", SYSTEM_PROMPT)
        self.assertIn("exactly one action", SYSTEM_PROMPT)
        self.assertIn("observable evidence for the next session", SYSTEM_PROMPT)
        self.assertIn("'practice restraint'", SYSTEM_PROMPT)
        self.assertIn("test -> observe ->\nlearn", SYSTEM_PROMPT)

    def test_varanasi_conflict_fixture_accepts_current_behavioral_build_over_historical_software_task(self):
        fixture = VARANASI_CONFLICT
        saved = self.session("varanasi-conflict", **fixture["session"])
        context = fixture["prior_context"]
        generated = offline_result(saved, [], context)
        generated["build_action"] = {
            "action": fixture["expected_build_direction"],
            "reasoning": "The current conflict and prior environment pattern make deliberate adaptation the most useful test today.",
            "done_when": "One household rule is followed before a reminder, and the resulting friction or lack of friction is recorded for the next session.",
        }
        body = {
            "status": "completed",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}],
            "usage": {"input_tokens": 100, "output_tokens": 50, "total_tokens": 150},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ) as send:
            result, _ = call_openai(saved, [], context)
        self.assertEqual(result["build_action"], generated["build_action"])
        self.assertIn("household rule", result["build_action"]["action"])
        self.assertNotIn("feedback capture", result["build_action"]["action"].lower())
        self.assertIn("recorded", result["build_action"]["done_when"])
        self.assertEqual(result["reflection"], generated["reflection"])
        self.assertEqual(result["posts"], generated["posts"])
        self.assertEqual(result["network"], generated["network"])
        self.assertEqual(result["memory"], generated["memory"])
        payload = json.loads(send.call_args.args[0].data)
        model_input = json.loads(payload["input"][1]["content"])
        self.assertEqual(model_input["raw_brain_dump"], fixture["session"]["raw_brain_dump"])
        self.assertEqual(model_input["prior_context"], context)
        self.assertEqual(model_input["prior_context"]["behavioral_evidence"][0]["status"], "todo")

    def test_mocked_responses_api_request_and_output(self):
        prior = self.session(
            "prior-live-context",
            date="2026-09-03",
            raw_brain_dump="I decided to build today. A customer said they could not understand the positioning.",
            networking_input="",
        )
        process_session(self.db, prior["id"])
        saved = self.session("live-request")
        context = self.db.context(saved)
        candidates = parse_candidates(saved["networking_input"])
        generated = offline_result(saved, candidates, context)
        body = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}], "usage": {"input_tokens": 1200, "input_tokens_details": {"cached_tokens": 300, "cache_write_tokens": 100}, "output_tokens": 450, "output_tokens_details": {"reasoning_tokens": 150}, "total_tokens": 1650}}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())) as send:
            result, usage = call_openai(saved, candidates, context)
        self.assertEqual(len(result["posts"]), 3)
        self.assertEqual(result, generated)
        self.assertEqual(usage["input_tokens"], 1200)
        self.assertEqual(usage["cached_input_tokens"], 300)
        self.assertEqual(usage["reasoning_tokens"], 150)
        self.assertEqual(usage["total_tokens"], 1650)
        self.assertEqual(usage["estimated_cost_usd"], 0.00731)
        request = send.call_args.args[0]
        self.assertEqual(request.full_url, "https://api.openai.com/v1/responses")
        payload = json.loads(request.data)
        self.assertEqual(payload["model"], "gpt-5.6-terra")
        self.assertFalse(payload["store"])
        self.assertEqual(payload["max_output_tokens"], 3000)
        self.assertEqual(payload["reasoning"], {"effort": "low"})
        self.assertTrue(payload["text"]["format"]["strict"])
        model_input = json.loads(payload["input"][1]["content"])
        self.assertEqual(model_input["raw_brain_dump"], SAMPLE["raw_brain_dump"])
        self.assertEqual(model_input["prior_context"]["recent_sessions"][0]["id"], prior["id"])
        self.assertEqual(model_input["prior_context"]["behavioral_evidence"][0]["status"], "todo")
        self.assertIn("external_evidence", {item["evidence_type"] for item in model_input["prior_context"]["memory"]})

    def test_interrupted_generation_recovers_on_restart(self):
        saved = self.session()
        self.db.set_status(saved["id"], "processing")
        recovered = Database(self.db.path)
        self.assertEqual(recovered.get_session(saved["id"])["status"], "saved")
        self.assertEqual(process_session(recovered, saved["id"])["status"], "complete")

    def test_http_daily_flow_and_local_boundaries(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        origin = f"http://127.0.0.1:{server.server_address[1]}"

        def request(path, data=None, method=None, headers=None):
            req = urllib.request.Request(origin + path, data=json.dumps(data).encode() if data is not None else None,
                                         method=method, headers={"Content-Type": "application/json", **(headers or {})})
            with urllib.request.urlopen(req, timeout=5) as response:
                return json.load(response)

        saved = request("/api/sessions", {"id": "http-test", **SAMPLE})
        self.assertEqual(saved["status"], "saved")
        result = request("/api/sessions/http-test/process", {})
        self.assertEqual(result["status"], "complete")
        self.assertEqual(len(request("/api/sessions")), 1)
        self.assertEqual(request("/api/sessions/http-test")["raw_brain_dump"], SAMPLE["raw_brain_dump"])
        with self.assertRaises(urllib.error.HTTPError) as error:
            request("/api/sessions", {}, headers={"Origin": "https://unrelated.example"})
        self.assertEqual(error.exception.code, 403)
        error.exception.close()
        for path in ["/.env", "/data/clarity.sqlite3", "/../src/config.py"]:
            with self.assertRaises(urllib.error.HTTPError) as error:
                request(path)
            self.assertEqual(error.exception.code, 404)
            error.exception.close()
        with self.assertRaises(urllib.error.HTTPError) as error:
            request("/api/sessions", {"id": "bad", **SAMPLE, "raw_brain_dump": "  "})
        self.assertEqual(error.exception.code, 400)
        error.exception.close()

    def test_long_unpunctuated_brain_dump_can_be_processed(self):
        result = process_session(self.db, self.session(raw_brain_dump="I want to build a useful product " * 1500)["id"])
        self.assertEqual(len(result["posts"]), 3)
        self.assertEqual(result["raw_brain_dump"], "I want to build a useful product " * 1500)


    def test_conversation_turns_are_exact_and_assistant_text_is_transcript_only(self):
        conversation = self.conversation()
        first = "I want to test whether people will pay for ACC."
        result = submit_conversation_turn(self.db, conversation["id"], first, "text")
        stored = result["conversation"]
        self.assertEqual(stored["status"], "active")
        self.assertEqual([(turn["speaker"], turn["text"]) for turn in stored["turns"]], [
            ("user", first), ("assistant", result["response"]["reply"]),
        ])
        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["recent_turns"][0]["text"], first)
        self.assertNotIn(result["response"]["reply"], " ".join(item["text"] for item in context["memory"]))

    def test_conversation_get_and_context_are_refresh_safe_and_bounded(self):
        conversation = self.conversation("bounded-conversation")
        for index in range(8):
            self.db.start_conversation_turn(conversation["id"], f"Turn {index}: I am testing a paid product offer.", "text")
            self.db.save_conversation_assistant_turn(conversation["id"], f"Assistant response {index}.")
        restored = Database(self.db.path).get_conversation(conversation["id"])
        self.assertEqual(len(restored["turns"]), 16)
        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(len(context["recent_turns"]), 12)
        self.assertEqual(context["recent_turns"][-1]["text"], "Assistant response 7.")
        self.assertLessEqual(len(context["recent_sessions"]), 3)
        self.assertLessEqual(len(context["build_actions"]), 5)

    def test_people_question_retrieves_compact_discovery_evidence_and_user_feedback(self):
        discovery = self.session("socialdata-discovery", date="2026-09-23", title="People discovery run")
        self.db.set_status(discovery["id"], "complete")
        self.stored_network_candidate(
            discovery, "real-discovery-1", "discovery", "@realbuilder", "Real Builder", rank=1, provider="socialdata",
            assessment={"why_you": "The earlier ACC assessment matched a builder audience."},
        )
        self.stored_network_candidate(discovery, "real-discovery-2", "discovery", "@realcreator", "Real Creator", rank=2, provider="socialdata")
        feedback = self.session(
            "socialdata-feedback", date="2026-09-24", title="Reviewing People candidates",
            raw_brain_dump="I reviewed the SocialData People candidates. They were not really the people I wanted to know.",
        )
        self.db.set_status(feedback["id"], "complete")
        conversation = self.conversation("socialdata-history-question", date="2026-10-05")
        self.db.start_conversation_turn(
            conversation["id"], "What happened when we tried SocialData People discovery? Did it surface candidates and were they good?", "text"
        )

        context = self.db.conversation_context(conversation["id"])
        people = next(record for record in context["product_history"] if record["record_type"] == "people_discovery")
        self.assertEqual(people["provenance"], "database_product_record")
        self.assertEqual(people["origin"], "discovery")
        self.assertEqual(people["provider"], "socialdata")
        self.assertEqual(people["candidate_count"], 2)
        self.assertEqual([item["handle"] for item in people["candidates"]], ["@realbuilder", "@realcreator"])
        self.assertIn("does not prove why the user liked or rejected", people["known_limit"])
        self.assertEqual(context["episodic_history"][0]["provenance"], "user_authored_session")
        self.assertIn("not really the people", context["episodic_history"][0]["excerpt"])
        self.assertIn("database product record", CONVERSATION_PROMPT)
        self.assertIn("prior_acc_assessment", CONVERSATION_PROMPT)

    def test_manual_people_candidates_are_never_presented_as_provider_discovery(self):
        manual = self.session("manual-people", date="2026-09-23", title="Manual networking input")
        self.db.set_status(manual["id"], "complete")
        self.stored_network_candidate(manual, "manual-example", "manual", "", "Example: Solo product builder", rank=1)
        conversation = self.conversation("manual-people-question", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "What People candidates did we store before?", "text")

        records = self.db.conversation_context(conversation["id"])["product_history"]
        record = next(item for item in records if item["domain"] == "people")
        self.assertEqual(record["record_type"], "people_manual_candidates")
        self.assertEqual(record["origin"], "manual")
        self.assertIsNone(record["provider"])
        self.assertIn("manually supplied", record["event"])

    def test_unrelated_conversation_excludes_people_history_and_never_injects_provider_payloads(self):
        discovery = self.session("unrelated-discovery", date="2026-09-23", title="People discovery run")
        self.db.set_status(discovery["id"], "complete")
        self.stored_network_candidate(discovery, "unrelated-real", "discovery", "@realbuilder", "Real Builder", rank=1, provider="socialdata")
        conversation = self.conversation("meditation-question", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "I want to reflect on meditation and patience today.", "text")

        context = self.db.conversation_context(conversation["id"])
        self.assertFalse(any(record["domain"] == "people" for record in context["product_history"]))
        self.assertNotIn("provider-payload-must-not-enter-context", json.dumps(context))

    def test_structured_history_is_relevance_selected_and_bounded(self):
        for index in range(10):
            session = self.session(f"bounded-discovery-{index}", date=f"2026-09-{10 + index:02d}", title="People discovery run")
            self.db.set_status(session["id"], "complete")
            self.stored_network_candidate(session, f"bounded-candidate-{index}", "discovery", f"@builder{index}", f"Builder {index}", rank=1, provider="socialdata")
        conversation = self.conversation("bounded-history-question", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "What happened in our prior People discovery experiments?", "text")

        context = self.db.conversation_context(conversation["id"])
        self.assertLessEqual(len(context["product_history"]), 6)
        self.assertTrue(all(len(record.get("candidates", [])) <= 5 for record in context["product_history"]))
        priority = context["priority_context"]
        self.assertLessEqual(len(priority["governing_evidence"]), 4)
        self.assertLessEqual(len(priority["current_bottlenecks"]), 4)
        self.assertLessEqual(len(priority["experiment_evidence"]), 2)

    def test_priority_context_surfaces_phase_and_bottleneck_above_prior_generated_advice(self):
        phase = self.session("phase-evidence", date="2026-10-01", title="ACC product phase")
        self.db.set_status(phase["id"], "complete")
        self.stored_memory(
            phase, "phase-memory", "business", "product direction", "stated_goal",
            "The current phase is making ACC useful enough for daily personal use before expanding external testing.",
        )
        bottleneck = self.session("phase-bottleneck", date="2026-10-02", title="ACC daily use")
        self.db.set_status(bottleneck["id"], "complete")
        self.stored_memory(
            bottleneck, "bottleneck-memory", "business", "bottlenecks", "reported_behavior",
            "ACC is not yet useful enough to use every day without getting in the way.",
        )
        self.stored_build(phase, "generic-external-test", "Ask an external person to try ACC today.")
        conversation = self.conversation("priority-business-question", date="2026-10-05")
        self.db.start_conversation_turn(
            conversation["id"], "What is the most important business decision and action for ACC today?", "text"
        )

        context = self.db.conversation_context(conversation["id"])
        priority = context["priority_context"]
        self.assertEqual(context["conversation_mode"]["mode"], "decision")
        self.assertIn("daily personal use", " ".join(item["statement"] for item in priority["governing_evidence"]))
        self.assertIn("not yet useful enough", " ".join(item["statement"] for item in priority["current_bottlenecks"]))
        self.assertNotIn("Ask an external person", json.dumps(priority))
        self.assertIn("Past ACC suggestions", CONVERSATION_PROMPT)
        self.assertIn("current_bottlenecks", CONVERSATION_PROMPT)

    def test_priority_context_preserves_corrections_and_experiment_state_without_promoting_old_advice(self):
        old = self.session("older-direction", date="2026-09-20", title="Older direction")
        self.db.set_status(old["id"], "complete")
        self.stored_memory(old, "old-phase", "business", "product direction", "stated_goal", "The next phase is broad external testing.")
        corrected = self.session("newer-correction", date="2026-10-03", title="Changed direction")
        self.db.set_status(corrected["id"], "complete")
        self.stored_memory(
            corrected, "new-phase", "business", "decisions", "decision",
            "External testing is deliberately deferred until the daily workflow is useful to the user.",
        )
        self.stored_memory(
            corrected, "completed-experiment", "business", "experiments", "reported_behavior",
            "The first external testing experiment was completed and did not establish the current next step.",
        )
        self.stored_build(old, "old-advice", "Repeat the completed external test.", status="done")
        conversation = self.conversation("new-direction-question", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "What should I prioritize for the ACC business today?", "text")

        priority = self.db.conversation_context(conversation["id"])["priority_context"]
        governing = priority["governing_evidence"]
        self.assertEqual(governing[0]["authority"], "explicit_user_decision")
        self.assertIn("deliberately deferred", governing[0]["statement"])
        self.assertEqual(priority["experiment_evidence"][0]["authority"], "user_reported_experiment")
        self.assertNotIn("Repeat the completed external test", json.dumps(priority))

    def test_old_governing_evidence_remains_available_when_no_newer_direction_exists(self):
        old = self.session("old-governing-evidence", date="2026-07-01", title="Enduring direction")
        self.db.set_status(old["id"], "complete")
        self.stored_memory(
            old, "enduring-goal", "business", "product direction", "stated_goal",
            "Build a durable product that helps independent people act on clear decisions.",
        )
        conversation = self.conversation("old-direction-question", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "What business direction should I focus on today?", "text")

        governing = self.db.conversation_context(conversation["id"])["priority_context"]["governing_evidence"]
        self.assertEqual(governing[0]["date"], "2026-07-01")
        self.assertIn("durable product", governing[0]["statement"])

    def test_personal_decision_does_not_receive_unrelated_business_priority_context(self):
        business = self.session("unrelated-business-phase", date="2026-10-01", title="Business phase")
        self.db.set_status(business["id"], "complete")
        self.stored_memory(business, "unrelated-business-memory", "business", "decisions", "decision", "Spend today on revenue outreach.")
        conversation = self.conversation("personal-priority-question", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "What should I do to deepen my meditation practice today?", "text")

        priority = self.db.conversation_context(conversation["id"])["priority_context"]
        self.assertEqual(priority["governing_evidence"], [])
        self.assertEqual(priority["current_bottlenecks"], [])

    def test_natural_multitopic_reflection_does_not_inherit_an_earlier_decision_request(self):
        conversation = self.conversation("natural-reflection", date="2026-10-05")
        self.db.start_conversation_turn(conversation["id"], "What should I work on for ACC today?", "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "I can help make that decision when you are ready.")
        reflection = (
            "I have an idea for a simple onboarding guide, and newsletter still feels missing from the product picture. "
            "I am leaving for a retreat soon. Marriage has been difficult, but meditation is helping. I may read Osho "
            "instead of drawing in the evening and return to the Gita later in the day."
        )
        self.db.start_conversation_turn(conversation["id"], reflection, "text")

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"], {"mode": "explore", "signal": "exploratory_or_open_question"})
        self.assertEqual(context["priority_context"]["governing_evidence"], [])
        self.assertEqual(context["priority_context"]["current_bottlenecks"], [])
        self.assertIn("Mentioned now does not mean do now", CONVERSATION_PROMPT)

    def test_exploratory_product_idea_is_not_treated_as_a_decision(self):
        conversation = self.conversation("exploratory-product-idea", date="2026-10-05")
        self.db.start_conversation_turn(
            conversation["id"], "I am wondering whether a guided first session could help new users understand ACC.", "text"
        )

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"]["mode"], "explore")
        self.assertEqual(context["priority_context"]["current_user_evidence"], [])
        self.assertIn("idea and a commitment", CONVERSATION_PROMPT)

    def test_reflection_and_explicit_plan_requests_use_distinct_conversation_modes(self):
        reflection = self.conversation("personal-reflection-mode", date="2026-10-05")
        self.db.start_conversation_turn(
            reflection["id"], "Marriage has been difficult lately, but meditation is helping me stay less reactive.", "text"
        )
        plan = self.conversation("explicit-plan-mode", date="2026-10-05")
        self.db.start_conversation_turn(plan["id"], "I am ready to create today's plan from this conversation.", "text")

        reflection_context = self.db.conversation_context(reflection["id"])
        plan_context = self.db.conversation_context(plan["id"])
        self.assertEqual(reflection_context["conversation_mode"]["mode"], "reflect")
        self.assertEqual(reflection_context["priority_context"]["governing_evidence"], [])
        self.assertEqual(plan_context["conversation_mode"]["mode"], "plan")

    def test_reflect_mode_prompt_allows_one_grounded_curiosity_move_without_advice(self):
        conversation = self.conversation("reflect-curiosity", date="2026-10-06")
        self.db.start_conversation_turn(
            conversation["id"],
            "Meditation helped twice today, but I still got angry with my wife this morning.",
            "text",
        )

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"]["mode"], "reflect")
        self.assertIn("specific curiosity move", CONVERSATION_PROMPT)
        self.assertIn("question must come directly from the user's words", CONVERSATION_PROMPT)
        self.assertIn("Curiosity is not\nadvice, a task, or a disguised action plan", CONVERSATION_LANGUAGE_EXTENSION)
        self.assertIn("What happened just before you got angry?", CONVERSATION_LANGUAGE_EXTENSION)

    def test_reflect_mode_does_not_turn_a_user_observation_into_an_action_recommendation(self):
        conversation = self.conversation("reflect-not-advice", date="2026-10-07")
        self.db.start_conversation_turn(
            conversation["id"],
            "Sometimes I keep speculating about ACC instead of using it and seeing what sucks.",
            "text",
        )

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"]["mode"], "reflect")
        self.assertEqual(context["priority_context"]["current_user_evidence"], [])
        self.assertIn("do not recommend an action, suggest an experiment, prescribe a\nnext step", CONVERSATION_PROMPT)
        self.assertIn("describe an action the user already reported", CONVERSATION_PROMPT)
        self.assertIn("do not offer a recommendation,\naction suggestion, experiment, or implied next step", CONVERSATION_LANGUAGE_EXTENSION)

    def test_explore_mode_prompt_keeps_an_idea_tentative_and_curiosity_optional(self):
        conversation = self.conversation("explore-curiosity", date="2026-10-06")
        self.db.start_conversation_turn(
            conversation["id"],
            "I am wondering whether a short welcome guide could help first-time ACC users.",
            "text",
        )

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"]["mode"], "explore")
        self.assertEqual(context["priority_context"]["current_user_evidence"], [])
        self.assertIn("preserve the distinction between an idea and a commitment", CONVERSATION_PROMPT)
        self.assertIn("Do not force\na question when the thought is complete", CONVERSATION_PROMPT)
        self.assertIn("A question is never required", CONVERSATION_LANGUAGE_EXTENSION)

    def test_explore_mode_does_not_turn_a_possibility_into_an_experiment_or_commitment(self):
        conversation = self.conversation("explore-not-advice", date="2026-10-07")
        self.db.start_conversation_turn(
            conversation["id"],
            "Maybe a welcome guide could help a new ACC user understand the first session.",
            "text",
        )

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"]["mode"], "explore")
        self.assertEqual(context["priority_context"]["governing_evidence"], [])
        self.assertIn("do not ask the user to try or change something inside a question", CONVERSATION_LANGUAGE_EXTENSION)
        self.assertIn("never frame it as a recommendation", CONVERSATION_PROMPT)

    def test_stopping_with_unfinished_self_chosen_commitments_exposes_a_single_closure_challenge_cue(self):
        history = self.session("closure-commitment", date="2026-10-07", title="Practices that matter")
        self.db.set_status(history["id"], "complete")
        self.stored_memory(
            history, "gita-commitment", "person", "goals", "stated_goal",
            "Bhagavad Gita reading and meditation matter as daily practices.",
            "I want Bhagavad Gita reading and meditation to remain part of my day.",
        )
        conversation = self.conversation("closure-challenge", date="2026-10-08")
        self.db.start_conversation_turn(
            conversation["id"],
            "I spent less than an hour on ACC and did not do my Gita reading or meditation today.",
            "text",
        )
        self.db.save_conversation_assistant_turn(conversation["id"], "I hear that those things remain unfinished today.")
        self.db.start_conversation_turn(conversation["id"], "We'll do that tomorrow. Today I'm a bit tired.", "text")

        closure = self.db.conversation_context(conversation["id"])["closure_context"]
        self.assertTrue(closure["active"])
        self.assertEqual(closure["stopping_signal"], "defer_until_tomorrow")
        self.assertFalse(closure["recovery_signal"])
        self.assertEqual(closure["commitments"][0]["provenance"], "user_authored_memory_source")
        self.assertIn("Gita reading", closure["commitments"][0]["source_quote"])
        self.assertIn("challenge them once, calmly", CONVERSATION_PROMPT)
        self.assertIn("strong, direct evidence", CONVERSATION_PROMPT)

    def test_stopping_after_meaningful_completed_work_has_completion_evidence(self):
        completed = self.session("closure-completed", date="2026-10-08", title="Completed work")
        self.db.set_status(completed["id"], "complete")
        self.stored_build(completed, "closure-done-build", "Finished the first-session walkthrough.", status="done")
        conversation = self.conversation("closure-completed-work", date="2026-10-08")
        self.db.start_conversation_turn(conversation["id"], "I'm exhausted, I'm done for today.", "text")

        closure = self.db.conversation_context(conversation["id"])["closure_context"]
        self.assertTrue(closure["active"])
        self.assertEqual(closure["completed_build_evidence"][0]["provenance"], "database_product_record")
        self.assertIn("Finished the first-session walkthrough", closure["completed_build_evidence"][0]["action"])
        self.assertIn("meaningful work or no relevant unfinished self-chosen commitment, support stopping", CONVERSATION_PROMPT)

    def test_closure_does_not_invent_commitments_and_respects_stated_recovery(self):
        conversation = self.conversation("closure-recovery", date="2026-10-08")
        self.db.start_conversation_turn(conversation["id"], "I am sick with a fever, so I am done for today.", "text")

        closure = self.db.conversation_context(conversation["id"])["closure_context"]
        self.assertTrue(closure["active"])
        self.assertTrue(closure["recovery_signal"])
        self.assertEqual(closure["commitments"], [])
        self.assertIn("If `recovery_signal` is true, support rest", CONVERSATION_PROMPT)
        self.assertIn("Never invent a\ncommitment", CONVERSATION_PROMPT)

    def test_closure_respects_agency_after_an_earlier_stopping_signal(self):
        conversation = self.conversation("closure-agency", date="2026-10-08")
        self.db.start_conversation_turn(conversation["id"], "I am done for today.", "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "Before we call it, are you choosing to skip it today?")
        self.db.start_conversation_turn(conversation["id"], "We'll do that tomorrow. I am still tired.", "text")

        closure = self.db.conversation_context(conversation["id"])["closure_context"]
        self.assertEqual(closure["prior_stopping_signals"], 1)
        self.assertIn("do not repeat the challenge; respect the user's choice to stop", CONVERSATION_PROMPT)

    def test_decision_and_plan_prompt_instructions_remain_distinct_from_curiosity_modes(self):
        self.assertIn("In `decision` mode, make a recommendation using the priority discipline below", CONVERSATION_PROMPT)
        self.assertIn("In `plan` mode, help organize an explicitly requested plan", CONVERSATION_PROMPT)
        self.assertIn("do not manufacture a task, priority, or product decision", CONVERSATION_PROMPT)
        self.assertIn("narrow exception to the normal non-prescriptive reflect/explore behavior", CONVERSATION_PROMPT)

    def test_latest_explicit_user_decision_can_update_direction_for_a_new_decision_request(self):
        old = self.session("old-external-phase", date="2026-10-01", title="Earlier phase")
        self.db.set_status(old["id"], "complete")
        self.stored_memory(old, "old-external-direction", "business", "product direction", "stated_goal", "The next phase is external testing.")
        conversation = self.conversation("new-current-direction", date="2026-10-05")
        latest = "I have decided ACC daily personal use comes before external testing. What should I prioritize today?"
        self.db.start_conversation_turn(conversation["id"], latest, "text")

        context = self.db.conversation_context(conversation["id"])
        self.assertEqual(context["conversation_mode"]["mode"], "decision")
        self.assertEqual(context["priority_context"]["current_user_evidence"][-1]["text"], latest)
        self.assertIn("The next phase is external testing", context["priority_context"]["governing_evidence"][0]["statement"])

    def test_build_exploration_persists_without_creating_a_project(self):
        exploration = self.db.get_or_create_build_exploration("2026-10-09")
        self.assertEqual(exploration["purpose"], "build_explore")
        self.assertIsNone(exploration["project_id"])
        self.db.start_conversation_turn(exploration["id"], "I might build a small onboarding guide.", "text")
        self.db.save_conversation_assistant_turn(exploration["id"], "What would the guide need to help a new person understand?")
        reopened = Database(self.db.path).get_or_create_build_exploration("2026-10-10")
        self.assertEqual(reopened["id"], exploration["id"])
        self.assertEqual([turn["text"] for turn in reopened["turns"]], [
            "I might build a small onboarding guide.",
            "What would the guide need to help a new person understand?",
        ])
        self.assertEqual(self.db.list_build_projects(), [])
        self.assertEqual(self.db.list_sessions(), [])

    def test_explicit_build_confirmation_creates_one_project_and_keeps_exploration_history(self):
        exploration = self.db.get_or_create_build_exploration("2026-10-09")
        with self.assertRaisesRegex(ValueError, "at least one BUILD thought"):
            self.db.create_build_project_from_exploration(exploration["id"], "Too early", "")
        self.db.start_conversation_turn(exploration["id"], "I want to make ACC easier for a new person to use.", "text")
        self.db.save_conversation_assistant_turn(exploration["id"], "What part of first use feels hardest to explain?")
        created = self.db.create_build_project_from_exploration(
            exploration["id"], "First-use guide", "Help a new person understand the first ACC session."
        )
        self.assertEqual(created["name"], "First-use guide")
        self.assertEqual(created["status"], "active")
        self.assertEqual(created["conversation"]["id"], exploration["id"])
        self.assertEqual(created["conversation"]["purpose"], "build_project")
        self.assertEqual(created["conversation"]["project_id"], created["id"])
        self.assertEqual(len(created["conversation"]["turns"]), 2)
        repeated = self.db.create_build_project_from_exploration(
            exploration["id"], "Different name must not create another project", ""
        )
        self.assertEqual(repeated["id"], created["id"])
        self.assertEqual(len(self.db.list_build_projects()), 1)

    def test_build_project_context_is_bounded_and_isolated_by_project(self):
        first_exploration = self.db.get_or_create_build_exploration("2026-10-09")
        self.db.start_conversation_turn(first_exploration["id"], "I want to make onboarding easier for new ACC users.", "text")
        self.db.save_conversation_assistant_turn(first_exploration["id"], "What should a first-time user understand?")
        first = self.db.create_build_project_from_exploration(first_exploration["id"], "Onboarding guide", "Explain a first ACC session.")
        self.db.start_conversation_turn(first["conversation"]["id"], "The guide should show one real first session.", "text")
        self.db.save_conversation_assistant_turn(first["conversation"]["id"], "That keeps the guide tied to actual use.")
        second_exploration = self.db.get_or_create_build_exploration("2026-10-10")
        self.db.start_conversation_turn(second_exploration["id"], "I may want to write a newsletter about ACC.", "text")
        self.db.save_conversation_assistant_turn(second_exploration["id"], "What would the newsletter make clearer?")
        second = self.db.create_build_project_from_exploration(second_exploration["id"], "Newsletter", "Share a weekly ACC lesson.")
        self.db.start_conversation_turn(second["conversation"]["id"], "I am still unsure whether this needs a newsletter.", "text")
        context = self.db.conversation_context(first["conversation"]["id"])
        self.assertEqual(context["build_context"]["conversation_kind"], "build_project")
        self.assertEqual(context["build_context"]["project"]["id"], first["id"])
        self.assertEqual(context["build_context"]["project"]["name"], "Onboarding guide")
        self.assertIn("first session", " ".join(turn["text"] for turn in context["build_context"]["recent_project_turns"]))
        self.assertNotIn("newsletter", " ".join(turn["text"].lower() for turn in context["build_context"]["recent_project_turns"]))
        self.assertEqual(self.db.get_build_project(second["id"])["conversation"]["id"], second_exploration["id"])

    def test_connected_context_migrates_an_existing_database_additively(self):
        legacy_path = Path(self.temp.name) / "legacy-connected-context.sqlite3"
        con = sqlite3.connect(legacy_path)
        try:
            con.execute(
                "CREATE TABLE build_projects (id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',"
                "status TEXT NOT NULL DEFAULT 'active',created_at TEXT NOT NULL,updated_at TEXT NOT NULL)"
            )
            con.commit()
        finally:
            con.close()

        migrated = Database(legacy_path)
        with migrated.connect() as con:
            tables = {row["name"] for row in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            version = con.execute("PRAGMA user_version").fetchone()[0]
        self.assertTrue({
            "connected_sources", "connected_source_projects", "connected_local_git_repositories", "connected_source_snapshots",
            "connected_context_items", "connected_context_evidence",
        }.issubset(tables))
        self.assertEqual(version, 6)
        self.assertEqual(migrated.list_build_projects(), [])

    def test_connected_source_registration_preserves_read_only_permissions_and_project_links(self):
        exploration = self.db.get_or_create_build_exploration("2026-10-10")
        self.db.start_conversation_turn(exploration["id"], "I want a project-aware development record.", "text")
        self.db.save_conversation_assistant_turn(exploration["id"], "What project should keep that record?")
        project = self.db.create_build_project_from_exploration(exploration["id"], "Connected context", "Record development evidence.")
        permissions = {"read_only": True, "scopes": ["project_status", "test_results"]}
        source = self.db.register_connected_source("codex:acc-local", "codex", "ACC Codex workspace", permissions)
        repeated = self.db.register_connected_source("codex:acc-local", "codex", "ACC Codex workspace", permissions)
        linked = self.db.link_connected_source_to_project(source["id"], project["id"])

        self.assertEqual(repeated["id"], source["id"])
        self.assertEqual(source["permissions"], permissions)
        self.assertEqual([item["id"] for item in linked], [source["id"]])
        with self.assertRaisesRegex(ValueError, "read-only"):
            self.db.register_connected_source("codex:write", "codex", "Unsafe source", {"read_only": False, "scopes": ["write"]})

    def test_connected_snapshots_deduplicate_and_reject_secrets_or_protected_paths(self):
        source = self.db.register_connected_source(
            "git:acc-local", "local_git", "ACC local repository", {"read_only": True, "scopes": ["repository_status"]}
        )
        evidence = {"branch": "main", "head": "synthetic-commit", "status": "clean"}
        first = self.db.store_connected_snapshot(source["id"], evidence, "git_status", "status-1", "2026-10-10T10:00:00+00:00")
        duplicate = self.db.store_connected_snapshot(source["id"], {"status": "clean", "head": "synthetic-commit", "branch": "main"}, "git_status")

        self.assertFalse(first["deduplicated"])
        self.assertTrue(duplicate["deduplicated"])
        self.assertEqual(duplicate["id"], first["id"])
        self.assertEqual(first["evidence"], evidence)
        with self.assertRaisesRegex(ValueError, "credentials or secrets"):
            self.db.store_connected_snapshot(source["id"], {"api_key": "not-stored"}, "git_status")
        with self.assertRaisesRegex(ValueError, "protected local files"):
            self.db.store_connected_snapshot(source["id"], {"path": ".env"}, "git_status")
        self.db.set_connected_source_status(source["id"], "revoked")
        with self.assertRaises(PermissionError):
            self.db.store_connected_snapshot(source["id"], {"branch": "main"}, "git_status")

    def test_connected_context_is_project_scoped_and_keeps_original_evidence(self):
        first_exploration = self.db.get_or_create_build_exploration("2026-10-10")
        self.db.start_conversation_turn(first_exploration["id"], "I want project evidence for onboarding.", "text")
        self.db.save_conversation_assistant_turn(first_exploration["id"], "What should count as onboarding evidence?")
        first = self.db.create_build_project_from_exploration(first_exploration["id"], "Onboarding", "Explain first use.")
        second_exploration = self.db.get_or_create_build_exploration("2026-10-11")
        self.db.start_conversation_turn(second_exploration["id"], "I want project evidence for a newsletter.", "text")
        self.db.save_conversation_assistant_turn(second_exploration["id"], "What should count as newsletter evidence?")
        second = self.db.create_build_project_from_exploration(second_exploration["id"], "Newsletter", "Share product lessons.")
        source = self.db.register_connected_source(
            "codex:acc-local", "codex", "ACC Codex workspace", {"read_only": True, "scopes": ["implementation_reports"]}
        )
        self.db.link_connected_source_to_project(source["id"], first["id"])
        snapshot = self.db.store_connected_snapshot(
            source["id"], {"report": "The fictional onboarding view is implemented.", "verification": "tests passed"},
            "codex_report", "report-1", "2026-10-10T11:00:00+00:00",
        )
        item = self.db.store_connected_context_item(
            source["id"], first["id"], "onboarding", "implementation_report", "completed",
            "The onboarding view is implemented and has a reported passing test result.", 0.8, [snapshot["id"]],
            observed_at="2026-10-10T11:00:00+00:00", last_verified_at="2026-10-10T11:05:00+00:00",
            evidence_locators={snapshot["id"]: "report and verification fields"},
        )
        duplicate = self.db.store_connected_context_item(
            source["id"], first["id"], "onboarding", "implementation_report", "completed",
            "The onboarding view is implemented and has a reported passing test result.", 0.8, [snapshot["id"]],
            observed_at="2026-10-10T11:00:00+00:00", last_verified_at="2026-10-10T11:05:00+00:00",
            evidence_locators={snapshot["id"]: "report and verification fields"},
        )

        self.assertEqual(duplicate["id"], item["id"])
        context = self.db.connected_context_for_project(first["id"])
        self.assertEqual(len(context), 1)
        self.assertEqual(context[0]["source"]["id"], source["id"])
        self.assertEqual(context[0]["permissions"], {"read_only": True, "scopes": ["implementation_reports"]})
        self.assertEqual(context[0]["confidence"], 0.8)
        self.assertEqual(context[0]["supporting_evidence"][0]["evidence"], snapshot["evidence"])
        self.assertEqual(self.db.connected_context_for_project(second["id"]), [])
        with self.assertRaises(PermissionError):
            self.db.store_connected_context_item(
                source["id"], second["id"], "newsletter", "observation", "open", "Unrelated project item.", 0.5,
                [snapshot["id"]], observed_at="2026-10-10T11:00:00+00:00",
            )

    def test_build_conversation_cannot_finalize_a_daily_session(self):
        exploration = self.db.get_or_create_build_exploration("2026-10-09")
        self.db.start_conversation_turn(exploration["id"], "I want to explore a product idea.", "text")
        with self.assertRaisesRegex(ValueError, "BUILD conversations"):
            finalize_conversation(self.db, exploration["id"])
        self.assertEqual(self.db.list_sessions(), [])
        daily = self.conversation("daily-conversation-stays-daily", date="2026-10-09")
        self.assertEqual(daily["purpose"], "daily_brain_dump")

    def test_build_retry_preserves_one_saved_turn_and_never_creates_a_duplicate_project(self):
        exploration = self.db.get_or_create_build_exploration("2026-10-09")
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_conversation_response", side_effect=LiveRequestError("fixture failure")
        ):
            with self.assertRaisesRegex(RuntimeError, "Your words are saved"):
                submit_conversation_turn(self.db, exploration["id"], "I want to make something useful.", "text")
        failed = self.db.get_conversation(exploration["id"])
        self.assertEqual([turn["speaker"] for turn in failed["turns"]], ["user"])
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_conversation_response", return_value=({"reply": "What would make it useful to one person?", "ready_to_finalize": False, "tentative_summary": None}, None)
        ):
            recovered = retry_conversation_turn(self.db, exploration["id"])
        self.assertEqual([turn["speaker"] for turn in recovered["conversation"]["turns"]], ["user", "assistant"])
        project = self.db.create_build_project_from_exploration(exploration["id"], "Useful thing", "")
        self.assertEqual(self.db.create_build_project_from_exploration(exploration["id"], "Other name", "")["id"], project["id"])
        self.assertEqual(len(self.db.list_build_projects()), 1)

    def test_build_conversation_uses_its_prompt_and_offline_mode_is_not_presented_as_contextual_ai(self):
        exploration = self.db.get_or_create_build_exploration("2026-10-09")
        self.db.start_conversation_turn(exploration["id"], "I may build an onboarding guide.", "text")
        current = self.db.get_conversation(exploration["id"])
        response = {"reply": "What would a new person need to understand first?", "ready_to_finalize": True, "tentative_summary": None}
        body = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(response)}]}]}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())) as send:
            actual, _ = call_conversation_response(current, self.db.conversation_context(exploration["id"]))
        payload = json.loads(send.call_args.args[0].data)
        self.assertEqual(payload["input"][0]["content"], BUILD_CONVERSATION_PROMPT)
        self.assertFalse(actual["ready_to_finalize"])
        offline = offline_conversation_response(current)
        self.assertIn("Offline mode is on", offline["reply"])
        self.assertFalse(offline["ready_to_finalize"])

    def test_build_project_migration_is_idempotent_and_legacy_daily_action_stays_readable(self):
        session = process_session(self.db, self.session("legacy-daily-build", networking_input="")["id"])
        reopened = Database(self.db.path)
        self.assertEqual(reopened.get_session(session["id"])["build_action"]["id"], session["build_action"]["id"])
        self.assertEqual(reopened.list_build_projects(), [])
        self.assertEqual(reopened.get_or_create_build_exploration("2026-10-09")["purpose"], "build_explore")

    def test_build_migrates_an_existing_conversation_table_idempotently(self):
        legacy_path = Path(self.temp.name) / "legacy-conversation.sqlite3"
        con = sqlite3.connect(legacy_path)
        try:
            con.execute(
                "CREATE TABLE conversation_sessions (id TEXT PRIMARY KEY,date TEXT NOT NULL,title TEXT NOT NULL,"
                "status TEXT NOT NULL DEFAULT 'active',final_session_id TEXT,response_failure_diagnostic TEXT,"
                "created_at TEXT NOT NULL,updated_at TEXT NOT NULL,finalized_at TEXT)"
            )
            con.commit()
        finally:
            con.close()
        migrated = Database(legacy_path)
        with migrated.connect() as con:
            columns = {row["name"] for row in con.execute("PRAGMA table_info(conversation_sessions)")}
            projects = con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='build_projects'").fetchone()
        self.assertTrue({"purpose", "project_id"}.issubset(columns))
        self.assertIsNotNone(projects)
        self.assertEqual(Database(legacy_path).list_build_projects(), [])

    def test_conversation_finalization_uses_only_user_turns_and_skips_old_gate(self):
        conversation = self.conversation("finalize-conversation")
        first = "I need evidence that someone will pay for ACC."
        second = "I will ask three builders to pay for an onboarding call."
        with patch("src.processing.call_understanding_gate") as gate:
            submit_conversation_turn(self.db, conversation["id"], first, "text")
            submit_conversation_turn(self.db, conversation["id"], second, "text")
            finalized = finalize_conversation(self.db, conversation["id"])
        session = finalized["session"]
        self.assertEqual(session["status"], "complete")
        self.assertEqual(session["raw_brain_dump"], f"{first}\n\n{second}")
        self.assertNotIn("I’ve saved", session["raw_brain_dump"])
        gate.assert_not_called()
        self.assertEqual(finalized["conversation"]["status"], "finalized")
        self.assertEqual(finalized["conversation"]["final_session_id"], session["id"])
        repeated = finalize_conversation(self.db, conversation["id"])
        self.assertEqual(repeated["session"]["id"], session["id"])
        self.assertEqual(len(self.db.list_sessions()), 1)

    def test_assistant_conversation_words_cannot_pass_final_source_grounding(self):
        conversation = self.conversation("conversation-provenance")
        self.db.start_conversation_turn(conversation["id"], "I want to validate a real paid offer.", "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "You should charge everyone immediately.")
        final = finalize_conversation(self.db, conversation["id"])["session"]
        result = self.grounded_result(final["raw_brain_dump"])
        result["memory"][0]["source_quote"] = "You should charge everyone immediately."
        with self.assertRaises(ValidationError):
            validate_result(result, final, [])

    def test_conversation_live_response_is_structured_bounded_and_not_final_output(self):
        conversation = self.conversation("conversation-live")
        self.db.start_conversation_turn(conversation["id"], "I have two offers and cannot decide which to test.", "text")
        current = self.db.get_conversation(conversation["id"])
        response = {"reply": "Which offer can you put in front of one real person this week?", "ready_to_finalize": True, "tentative_summary": "You are choosing a first test."}
        body = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(response)}]}], "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())) as send:
            actual, usage = call_conversation_response(current, self.db.conversation_context(conversation["id"]))
        self.assertFalse(actual["ready_to_finalize"])
        self.assertEqual(usage["total_tokens"], 15)
        self.assertEqual(actual["_response_diagnostic"]["provider_status"], "completed")
        self.assertEqual(actual["_response_diagnostic"]["reply_length"], len(response["reply"]))
        self.assertTrue(actual["_response_diagnostic"]["reply_ends_complete_sentence"])
        payload = json.loads(send.call_args.args[0].data)
        self.assertEqual(payload["text"]["format"]["schema"], CONVERSATION_SCHEMA)
        self.assertEqual(payload["max_output_tokens"], 3000)
        self.assertNotIn("maxLength", payload["text"]["format"]["schema"]["properties"]["reply"])
        self.assertEqual(payload["reasoning"], {"effort": "low"})
        self.assertIn("Never produce final Reflection, Posts, People recommendations, BUILD action, or Memory", CONVERSATION_PROMPT)
        self.assertIn("Respond with as much or as little as the conversation genuinely requires", CONVERSATION_PROMPT)
        self.assertNotIn("Aim for 350 to 800 characters", CONVERSATION_PROMPT)

    def test_conversation_accepts_short_medium_and_long_complete_replies_without_a_character_cap(self):
        conversation = self.conversation("conversation-natural-lengths")
        self.db.start_conversation_turn(conversation["id"], "Help me think through this.", "text")
        current = self.db.get_conversation(conversation["id"])
        replies = [
            "Yes.",
            "I think the next useful step is to separate what you observed from what you expect, then name the one question that would change your decision.",
            " ".join(["The stored record can tell us what happened, while the interpretation still needs care."] * 60) + ".",
        ]
        self.assertGreater(len(replies[-1]), 900)
        for reply in replies:
            with self.subTest(reply_length=len(reply)):
                response = {"reply": reply, "ready_to_finalize": False, "tentative_summary": None}
                body = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(response)}]}]}
                with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
                    actual, _ = call_conversation_response(current, self.db.conversation_context(conversation["id"]))
                self.assertEqual(actual["reply"], reply)

    def test_incomplete_conversation_provider_response_is_rejected_with_a_safe_reason(self):
        conversation = self.conversation("conversation-provider-incomplete")
        self.db.start_conversation_turn(conversation["id"], "Explain the evidence carefully.", "text")
        current = self.db.get_conversation(conversation["id"])
        body = {
            "status": "incomplete",
            "incomplete_details": {"reason": "max_output_tokens"},
            "output": [{"type": "message", "status": "incomplete", "content": []}],
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            with self.assertRaisesRegex(LiveRequestError, "Conversation did not complete") as error:
                call_conversation_response(current, self.db.conversation_context(conversation["id"]))
        self.assertEqual(error.exception.diagnostic["stage"], "provider_status")
        self.assertEqual(error.exception.diagnostic["response"]["incomplete_reason"], "max_output_tokens")

    def test_conversation_rejects_a_response_that_ends_mid_sentence(self):
        conversation = self.conversation("conversation-incomplete")
        self.db.start_conversation_turn(conversation["id"], "Help me choose one useful next action.", "text")
        current = self.db.get_conversation(conversation["id"])
        response = {"reply": "The next thing to do is", "ready_to_finalize": False, "tentative_summary": None}
        body = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(response)}]}], "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            with self.assertRaisesRegex(LiveRequestError, "Conversation output was invalid") as error:
                call_conversation_response(current, self.db.conversation_context(conversation["id"]))
        self.assertEqual(error.exception.diagnostic["stage"], "structured_output_validation")
        self.assertEqual(error.exception.diagnostic["validation"]["rule"], "conversation_complete_sentence")

    def test_conversation_response_diagnostic_is_persisted_without_response_text(self):
        conversation = self.conversation("conversation-diagnostic")
        response = {
            "reply": "Use one real conversation to test the offer.",
            "ready_to_finalize": False,
            "tentative_summary": None,
            "_response_diagnostic": {"provider_status": "completed", "reply_length": 45, "reply_ends_complete_sentence": True},
        }
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_conversation_response", return_value=(response, {"total_tokens": 9})):
            result = submit_conversation_turn(self.db, conversation["id"], "I need one real paid test.", "text")
        stored = result["conversation"]["turns"][-1]
        self.assertEqual(stored["response_diagnostic"]["provider_status"], "completed")
        self.assertNotIn("_response_diagnostic", result["response"])

    def test_conversation_failure_saves_user_turn_and_retry_does_not_duplicate_it(self):
        conversation = self.conversation("conversation-retry")
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_conversation_response", side_effect=LiveRequestError("offline test failure")):
            with self.assertRaisesRegex(RuntimeError, "Your words are saved"):
                submit_conversation_turn(self.db, conversation["id"], "This must survive a failed response.", "text")
        failed = self.db.get_conversation(conversation["id"])
        self.assertEqual(failed["status"], "response_failed")
        self.assertEqual(len(failed["turns"]), 1)
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_conversation_response", return_value=({"reply": "I am back.", "ready_to_finalize": False, "tentative_summary": None}, None)):
            recovered = retry_conversation_turn(self.db, conversation["id"])
        self.assertEqual([(turn["speaker"], turn["text"]) for turn in recovered["conversation"]["turns"]], [
            ("user", "This must survive a failed response."), ("assistant", "I am back."),
        ])

    def test_third_user_turn_failure_retries_that_saved_turn_without_duplicates(self):
        conversation = self.conversation("third-turn-retry")
        for text, reply in [
            ("I am testing the first part of this conversation.", "I hear the first part."),
            ("Now I want to check a second part of the history.", "I hear the second part."),
        ]:
            self.db.start_conversation_turn(conversation["id"], text, "text")
            self.db.save_conversation_assistant_turn(conversation["id"], reply)
        third_turn = "Tell me which stored records support each date you mentioned."
        failed_request = LiveRequestError("mocked transport failure", diagnostic={"stage": "provider_transport"})
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_conversation_response", side_effect=failed_request):
            with self.assertRaisesRegex(RuntimeError, "Your words are saved"):
                submit_conversation_turn(self.db, conversation["id"], third_turn, "text")
        failed = self.db.get_conversation(conversation["id"])
        self.assertEqual(failed["status"], "response_failed")
        self.assertEqual(failed["response_failure_diagnostic"], {
            "exception_type": "LiveRequestError", "kind": "live_request_error",
            "response": {"stage": "provider_transport"},
        })
        self.assertEqual([turn["text"] for turn in failed["turns"] if turn["speaker"] == "user"], [
            "I am testing the first part of this conversation.",
            "Now I want to check a second part of the history.",
            third_turn,
        ])
        with self.assertRaisesRegex(BlockingIOError, "saved unanswered turn"):
            submit_conversation_turn(self.db, conversation["id"], third_turn, "text")
        response = {"reply": "The stored records are separate from anything I infer.", "ready_to_finalize": False, "tentative_summary": None}
        with patch("src.processing.ai_enabled", return_value=True), patch("src.processing.call_conversation_response", return_value=(response, None)):
            recovered = retry_conversation_turn(self.db, conversation["id"])
        self.assertEqual([(turn["speaker"], turn["text"]) for turn in recovered["conversation"]["turns"]], [
            ("user", "I am testing the first part of this conversation."), ("assistant", "I hear the first part."),
            ("user", "Now I want to check a second part of the history."), ("assistant", "I hear the second part."),
            ("user", third_turn), ("assistant", response["reply"]),
        ])
        self.assertIsNone(recovered["conversation"]["response_failure_diagnostic"])

    def test_http_conversation_flow_and_finalization(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        origin = f"http://127.0.0.1:{server.server_address[1]}"

        def request(path, data, method="POST"):
            req = urllib.request.Request(origin + path, data=json.dumps(data).encode(), method=method, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as response:
                return json.load(response)

        created = request("/api/conversations", {"id": "http-conversation", "date": "2026-09-04", "title": "HTTP chat"})
        turn = request(f"/api/conversations/{created['id']}/turns", {"text": "I need a paid test.", "input_method": "text"})
        self.assertEqual(turn["conversation"]["turns"][0]["text"], "I need a paid test.")
        final = request(f"/api/conversations/{created['id']}/finalize", {})
        self.assertEqual(final["session"]["raw_brain_dump"], "I need a paid test.")
        self.assertEqual(final["session"]["learn"]["status"], "failed")
        retried = request(f"/api/learn/{final['session']['learn']['id']}/retry", {})
        self.assertEqual(retried["status"], "failed")
        self.assertEqual(retried["session_id"], final["session"]["id"])
        self.assertEqual(retried["conversation_id"], created["id"])

    def test_voice_transcript_uses_the_existing_turn_pipeline_and_preserves_input_method(self):
        conversation = self.conversation("voice-turn")
        transcript = "I want to test whether someone will pay for a useful ACC workflow."
        result = submit_conversation_turn(self.db, conversation["id"], transcript, "voice")
        stored = result["conversation"]
        self.assertEqual(stored["turns"][0]["speaker"], "user")
        self.assertEqual(stored["turns"][0]["text"], transcript)
        self.assertEqual(stored["turns"][0]["input_method"], "voice")
        self.assertEqual(stored["turns"][1]["speaker"], "assistant")

    def test_conversation_reply_normalizes_presentation_only_markdown_for_spoken_text(self):
        response = {
            "reply": "**The useful question** is whether one person will pay.",
            "ready_to_finalize": False,
            "tentative_summary": "Try the `paid` test.",
        }
        normalized = normalize_conversation_response(response)
        self.assertEqual(normalized["reply"], "The useful question is whether one person will pay.")
        self.assertEqual(normalized["tentative_summary"], "Try the paid test.")
        self.assertIn("read aloud", CONVERSATION_PROMPT)
        self.assertIn("Do not use\nheadings, bullets, Markdown", CONVERSATION_PROMPT)

    def learn_result(self, source_url="https://example.org/primary-source", title="Primary source title"):
        return {
            "topic": "Validate an offer with real users",
            "recommendations": [{
                "title": title,
                "source_url": source_url,
                "item_type": "article",
                "why_this_matters_now": "It is relevant to the user's current paid-validation decision.",
                "takeaway": "Use one concrete customer conversation to test an offer assumption.",
                "connection_to_user": "The current conversation is about finding evidence someone will pay.",
                "question_to_consider": "Which assumption can one conversation test this week?",
            }],
        }

    def learn_candidates(self, source_url="https://example.org/primary-source"):
        item = dict(self.learn_result(source_url)["recommendations"][0])
        item.pop("title")
        item.update({"relevance_score": 5, "time_sensitivity": "current", "timeless_reason": None})
        return {"topic": "Validate an offer with real users", "candidates": [item]}

    def learn_sources(self, source_url="https://example.org/primary-source", title="Primary source title"):
        return {source_url: {"url": source_url, "title": title, "publisher": "example.org"}}

    def completed_session_with_learn(self, identity="refresh-learn", source_url="https://example.org/original-source"):
        conversation = self.conversation(identity)
        user_turn = "I need evidence that one real customer will pay for ACC this week."
        self.db.start_conversation_turn(conversation["id"], user_turn, "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "Choose the smallest paid test you can run.")
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_openai", return_value=(self.grounded_result(user_turn), {"total_tokens": 10})
        ), patch(
            "src.processing.call_learn_web", return_value=(self.learn_result(source_url), self.learn_sources(source_url), {"total_tokens": 11})
        ):
            return conversation, finalize_conversation(self.db, conversation["id"])["session"]

    def learn_candidate(self, source_url, *, relevance=5, time_sensitivity="current", timeless_reason=None):
        candidate = self.learn_candidates(source_url)["candidates"][0]
        candidate.update({
            "relevance_score": relevance,
            "time_sensitivity": time_sensitivity,
            "timeless_reason": timeless_reason,
        })
        return candidate

    def test_learn_web_request_is_bounded_and_keeps_only_cited_sources(self):
        conversation = self.conversation("learn-web-context")
        self.db.start_conversation_turn(conversation["id"], "I need evidence that a customer will pay for ACC.", "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "Find the smallest paid test.")
        context = self.db.learn_context(conversation["id"])
        source_url = "https://example.org/primary-source"
        body = {
            "status": "completed",
            "output": [
                {"type": "web_search_call", "action": {"sources": [{"url": source_url, "title": "Primary source title", "published_at": "2026-09-01"}]}},
                {"type": "message", "content": [{"type": "output_text", "text": json.dumps(self.learn_candidates(source_url)), "annotations": [
                    {"type": "url_citation", "url_citation": {"url": source_url, "title": "Primary source title"}}
                ]}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())) as send:
            result, sources, usage = call_learn_web(context)
        payload = json.loads(send.call_args.args[0].data)
        self.assertEqual(payload["tools"], [{"type": "web_search"}])
        self.assertEqual(payload["tool_choice"], "required")
        self.assertEqual(payload["include"], ["web_search_call.action.sources"])
        self.assertEqual(payload["text"]["format"]["schema"], LEARN_SCHEMA)
        self.assertEqual(payload["max_output_tokens"], 3000)
        request_context = json.loads(payload["input"][1]["content"])
        supplied_context = request_context["bounded_user_context"]
        self.assertRegex(request_context["current_date"], r"^\d{4}-\d{2}-\d{2}$")
        self.assertEqual(supplied_context["active_conversation_id"], conversation["id"])
        self.assertLessEqual(len(supplied_context["recent_turns"]), 12)
        self.assertEqual(result["recommendations"][0]["title"], "Primary source title")
        self.assertEqual(sources[source_url]["publisher"], "example.org")
        self.assertEqual(sources[source_url]["published_date"], "2026-09-01")
        self.assertEqual(usage["total_tokens"], 15)
        self.assertIn("external references, never user evidence or memory", LEARN_PROMPT)

    def test_learn_accepts_direct_responses_citations_when_action_sources_have_no_titles(self):
        source_url = "https://example.org/real-source"
        body = {
            "status": "completed",
            "output": [
                {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [{"url": source_url}]}},
                {"type": "message", "content": [{"type": "output_text", "text": json.dumps(self.learn_candidates(source_url)), "annotations": [
                    {"type": "url_citation", "url": source_url, "title": "Exact Responses citation title", "start_index": 0, "end_index": 10}
                ]}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            result, sources, _ = call_learn_web({"recent_turns": []})
        self.assertEqual(result["recommendations"][0]["title"], "Exact Responses citation title")
        self.assertEqual(sources[source_url]["title"], "Exact Responses citation title")

    def test_learn_accepts_url_only_web_search_sources_without_message_annotations(self):
        """Responses `action.sources` supplies URLs; message citations are optional metadata."""
        source_url = "https://example.org/real-source"
        body = {
            "status": "completed",
            "output": [
                {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [{"url": source_url}]}},
                {"type": "message", "content": [{"type": "output_text", "text": json.dumps(self.learn_candidates(source_url)), "annotations": []}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            result, sources, _ = call_learn_web({"recent_turns": []})
        self.assertEqual(result["recommendations"][0]["source_url"], source_url)
        self.assertEqual(result["recommendations"][0]["title"], "example.org")
        self.assertEqual(sources[source_url]["title"], "example.org")

    def test_learn_current_source_outranks_and_excludes_stale_current_source(self):
        recent_url = "https://recent.example.org/research"
        stale_url = "https://stale.example.org/blog"
        value = {"topic": "Current AI product changes", "candidates": [
            self.learn_candidate(stale_url, relevance=5),
            self.learn_candidate(recent_url, relevance=4),
        ]}
        sources = {
            recent_url: {"url": recent_url, "title": "Current research", "publisher": "recent", "published_date": "2026-09-24"},
            stale_url: {"url": stale_url, "title": "Generic 2017 blog", "publisher": "stale", "published_date": "2017-04-12"},
        }

        result = validate_learn_result(value, sources, datetime(2026, 10, 4).date())

        self.assertEqual([item["source_url"] for item in result["recommendations"]], [recent_url])
        self.assertEqual(sources[recent_url]["freshness"], "current")
        self.assertEqual(sources[stale_url]["freshness"], "stale")

    def test_learn_retains_old_timeless_source_with_a_present_day_reason(self):
        source_url = "https://classic.example.org/framework"
        reason = "The primary framework is still directly useful for deciding what to build next."
        value = {"topic": "An enduring decision framework", "candidates": [
            self.learn_candidate(source_url, time_sensitivity="timeless", timeless_reason=reason),
        ]}
        sources = {
            source_url: {"url": source_url, "title": "A classic framework", "publisher": "classic", "published_date": "1971-01-01"},
        }

        result = validate_learn_result(value, sources, datetime(2026, 10, 4).date())

        self.assertEqual(result["recommendations"][0]["source_url"], source_url)
        self.assertEqual(sources[source_url]["freshness"], "timeless")
        self.assertIn(reason, result["recommendations"][0]["why_this_matters_now"])

    def test_learn_unknown_date_is_not_treated_as_current(self):
        current_url = "https://recent.example.org/current"
        unknown_url = "https://unknown.example.org/source"
        value = {"topic": "Current question", "candidates": [
            self.learn_candidate(unknown_url, relevance=5),
            self.learn_candidate(current_url, relevance=5),
        ]}
        sources = {
            current_url: {"url": current_url, "title": "Dated source", "publisher": "recent", "published_date": "2026-09-20"},
            unknown_url: {"url": unknown_url, "title": "Undated source", "publisher": "unknown"},
        }

        result = validate_learn_result(value, sources, datetime(2026, 10, 4).date())

        self.assertEqual([item["source_url"] for item in result["recommendations"]], [current_url, unknown_url])
        self.assertEqual(sources[unknown_url]["freshness"], "unknown")

    def test_learn_ranks_a_broad_candidate_pool_to_at_most_three_results(self):
        urls = [f"https://pool.example.org/{index}" for index in range(4)]
        value = {"topic": "A focused question", "candidates": [
            self.learn_candidate(url, relevance=index + 1) for index, url in enumerate(urls)
        ]}
        sources = {
            url: {"url": url, "title": f"Source {index}", "publisher": "pool", "published_date": "2026-09-01"}
            for index, url in enumerate(urls)
        }

        result = validate_learn_result(value, sources, datetime(2026, 10, 4).date())

        self.assertEqual(len(result["recommendations"]), 3)
        self.assertEqual([item["source_url"] for item in result["recommendations"]], list(reversed(urls[1:])))

    def test_learn_allows_fewer_than_three_when_the_pool_fails_quality_checks(self):
        stale_url = "https://stale.example.org/source"
        weak_timeless_url = "https://weak-classic.example.org/source"
        value = {"topic": "A changing question", "candidates": [
            self.learn_candidate(stale_url),
            self.learn_candidate(weak_timeless_url, time_sensitivity="timeless", timeless_reason="Too vague"),
        ]}
        sources = {
            stale_url: {"url": stale_url, "title": "Old current source", "publisher": "stale", "published_date": "2016-01-01"},
            weak_timeless_url: {"url": weak_timeless_url, "title": "Unsupported classic", "publisher": "weak", "published_date": "1971-01-01"},
        }

        result = validate_learn_result(value, sources, datetime(2026, 10, 4).date())

        self.assertEqual(result["recommendations"], [])

    def test_learn_drops_one_unreturned_recommendation_without_discarding_exact_source_matches(self):
        first_url = "https://first.example.org/source"
        second_url = "https://second.example.org/source"
        bad_url = "https://not-returned.example.org/source"
        first = self.learn_candidates(first_url)["candidates"][0]
        second = self.learn_candidates(second_url)["candidates"][0]
        bad = self.learn_candidates(bad_url)["candidates"][0]
        body = {
            "status": "completed",
            "output": [
                {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [{"url": first_url}, {"url": second_url}]}},
                {"type": "message", "content": [{"type": "output_text", "text": json.dumps({"topic": "Evidence-backed learning", "candidates": [first, second, bad]}), "annotations": []}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            result, sources, _ = call_learn_web({"recent_turns": []})
        self.assertEqual([item["source_url"] for item in result["recommendations"]], [first_url, second_url])
        self.assertNotIn(bad_url, sources)

    def test_learn_citation_failure_persists_safe_structural_diagnostics_and_usage(self):
        source_url = "https://example.org/real-source"
        bad = self.learn_candidates("https://example.org/not-returned")
        body = {
            "status": "completed",
            "output": [
                {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [{"url": source_url}]}},
                {"type": "message", "content": [{"type": "output_text", "text": json.dumps(bad), "annotations": [
                    {"type": "url_citation", "url": source_url, "title": "Exact Responses citation title"}
                ]}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())):
            with self.assertRaises(LearnRequestError) as raised:
                call_learn_web({"recent_turns": []})
        diagnostic = raised.exception.diagnostic
        self.assertEqual(diagnostic["kind"], "citation_validation")
        self.assertEqual(diagnostic["validation"]["rule"], "learn_source_provenance")
        self.assertEqual(diagnostic["response"]["web_search_call_count"], 1)
        self.assertEqual(diagnostic["response"]["direct_url_citation_count"], 1)
        self.assertEqual(raised.exception.usage["total_tokens"], 15)
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", side_effect=raised.exception
        ):
            run = run_learn(self.db)
        self.assertEqual(run["status"], "failed")
        self.assertEqual(run["diagnostic"]["kind"], "citation_validation")
        self.assertEqual(run["api_usage"]["total_tokens"], 15)
        self.assertNotIn("not-returned", json.dumps(run["diagnostic"]))

    def test_learn_incomplete_response_records_safe_status_and_reason(self):
        body = {
            "status": "incomplete",
            "incomplete_details": {"reason": "max_output_tokens"},
            "output": [
                {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": [{"url": "https://example.org/source"}]}},
                {"type": "message", "content": [{"type": "output_text", "text": "{}", "annotations": []}]},
            ],
            "usage": {"input_tokens": 10, "output_tokens": 1400, "total_tokens": 1410},
        }
        with patch.dict(os.environ, {"OPENAI_API_KEY": "test-only-placeholder"}), patch(
            "urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())
        ):
            with self.assertRaises(LearnRequestError) as raised:
                call_learn_web({"recent_turns": []})

        diagnostic = raised.exception.diagnostic
        self.assertEqual(diagnostic["kind"], "response_status")
        self.assertEqual(diagnostic["response"]["response_status"], "incomplete")
        self.assertEqual(diagnostic["response"]["incomplete_reason"], "max_output_tokens")
        self.assertEqual(diagnostic["response"]["web_search_call_count"], 1)
        self.assertEqual(diagnostic["response"]["action_source_url_count"], 1)
        self.assertEqual(diagnostic["response"]["usable_source_count"], 1)
        self.assertEqual(raised.exception.usage["output_tokens"], 1400)

    def test_learn_failure_logs_only_safe_completion_metadata(self):
        _, session = self.completed_session_with_learn("learn-safe-log")
        error = LearnRequestError(
            "incomplete", {"kind": "response_status", "response": {
                "response_status": "incomplete", "incomplete_reason": "max_output_tokens",
                "web_search_call_count": 2, "action_source_url_count": 59, "usable_source_count": 0,
            }}, {"output_tokens": 1400, "total_tokens": 30166},
        )
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", side_effect=error
        ), patch("builtins.print") as printed:
            refresh_session_learn(self.db, session["id"])

        message = printed.call_args.args[0]
        self.assertIn('"response_status": "incomplete"', message)
        self.assertIn('"incomplete_reason": "max_output_tokens"', message)
        self.assertIn('"action_source_url_count": 59', message)
        self.assertNotIn("https://", message)
        self.assertNotIn("test-only-placeholder", message)

    def test_learn_recommendations_persist_with_source_provenance_without_memory_writes(self):
        conversation = self.conversation("learn-persistence")
        source_url = "https://example.org/primary-source"
        before_memory = copy.deepcopy(self.db.memory())
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web",
            return_value=(self.learn_result(source_url), self.learn_sources(source_url), {"total_tokens": 20}),
        ):
            run = run_learn(self.db, conversation["id"])
        self.assertEqual(run["status"], "complete")
        self.assertEqual(run["recommendations"][0]["source_url"], source_url)
        self.assertEqual(run["recommendations"][0]["source_title"], "Primary source title")
        self.assertEqual(run["context_snapshot"]["active_conversation_id"], conversation["id"])
        self.assertEqual(self.db.memory(), before_memory)
        self.assertEqual(self.db.get_learn_run(run["id"])["recommendations"][0]["title"], "Primary source title")

    def test_finalizing_a_conversation_creates_one_session_linked_learn_run_with_current_context(self):
        conversation = self.conversation("finalize-learn")
        user_turn = "I need evidence that one real customer will pay for ACC this week."
        self.db.start_conversation_turn(conversation["id"], user_turn, "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "Choose the smallest paid test you can run.")
        observed_contexts = []

        def learn_response(context):
            observed_contexts.append(context)
            return self.learn_result(), self.learn_sources(), {"total_tokens": 11}

        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_openai", return_value=(self.grounded_result(user_turn), {"total_tokens": 10})
        ), patch("src.processing.call_learn_web", side_effect=learn_response) as search:
            final = finalize_conversation(self.db, conversation["id"])
            repeated = finalize_conversation(self.db, conversation["id"])

        learn = final["session"]["learn"]
        self.assertEqual(final["session"]["status"], "complete")
        self.assertEqual(learn["status"], "complete")
        self.assertEqual(learn["session_id"], final["session"]["id"])
        self.assertEqual(learn["conversation_id"], conversation["id"])
        self.assertEqual(learn["recommendations"][0]["source_url"], "https://example.org/primary-source")
        self.assertEqual(observed_contexts[0]["active_conversation_id"], conversation["id"])
        self.assertIn(user_turn, [turn["text"] for turn in observed_contexts[0]["recent_turns"]])
        self.assertLessEqual(len(observed_contexts[0]["recent_turns"]), 12)
        self.assertLessEqual(len(observed_contexts[0]["recent_sessions"]), 3)
        self.assertLessEqual(len(observed_contexts[0]["build_actions"]), 5)
        self.assertEqual(search.call_count, 1)
        self.assertEqual(repeated["session"]["learn"]["id"], learn["id"])

    def test_learn_failure_isolated_after_finalization_and_retryable(self):
        conversation = self.conversation("finalize-learn-failure")
        user_turn = "I want to test a paid ACC offer with a real person."
        self.db.start_conversation_turn(conversation["id"], user_turn, "text")
        self.db.save_conversation_assistant_turn(conversation["id"], "Name the first person you can ask.")
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_openai", return_value=(self.grounded_result(user_turn), {"total_tokens": 10})
        ), patch("src.processing.call_learn_web", side_effect=LearnRequestError("mocked web failure")):
            final = finalize_conversation(self.db, conversation["id"])

        self.assertEqual(final["conversation"]["status"], "finalized")
        self.assertEqual(final["session"]["status"], "complete")
        self.assertEqual(final["session"]["learn"]["status"], "failed")
        self.assertTrue(final["session"]["posts"])
        self.assertTrue(final["session"]["build_action"])
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", return_value=(self.learn_result(), self.learn_sources(), {"total_tokens": 9})
        ):
            retried = retry_learn(self.db, final["session"]["learn"]["id"])
        self.assertEqual(retried["status"], "complete")
        self.assertEqual(retried["session_id"], final["session"]["id"])

    def test_completed_session_refreshes_only_active_learn_with_the_same_context(self):
        conversation, session = self.completed_session_with_learn()
        before = self.db.get_session(session["id"])
        new_url = "https://example.org/refreshed-source"
        observed_contexts = []

        def refreshed_result(context):
            observed_contexts.append(context)
            return self.learn_result(new_url, "Refreshed source"), self.learn_sources(new_url, "Refreshed source"), {"total_tokens": 12}

        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_openai"
        ) as core_generation, patch("src.processing.call_learn_web", side_effect=refreshed_result) as search:
            response = refresh_session_learn(self.db, session["id"])

        after = self.db.get_session(session["id"])
        self.assertEqual(response["session_id"], session["id"])
        self.assertEqual(response["learn"]["recommendations"][0]["source_url"], new_url)
        self.assertEqual(after["learn"]["recommendations"][0]["source_url"], new_url)
        self.assertNotEqual(after["learn"]["id"], before["learn"]["id"])
        self.assertIsNone(after["learn_refresh"])
        self.assertEqual(search.call_count, 1)
        core_generation.assert_not_called()
        self.assertEqual(observed_contexts[0]["active_conversation_id"], conversation["id"])
        self.assertEqual(before["ai_response"], after["ai_response"])
        self.assertEqual(before["posts"], after["posts"])
        self.assertEqual(before["build_action"], after["build_action"])
        self.assertEqual(before["memory_updates"], after["memory_updates"])
        self.assertEqual(before["raw_brain_dump"], after["raw_brain_dump"])
        self.assertEqual(len([run for run in self.db.list_learn_runs() if run["session_id"] == session["id"]]), 1)

    def test_failed_or_empty_refresh_keeps_the_existing_cited_recommendations_active(self):
        _, session = self.completed_session_with_learn("refresh-preserve")
        original = self.db.get_session(session["id"])["learn"]
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", side_effect=LearnRequestError("mocked web failure")
        ):
            failed = refresh_session_learn(self.db, session["id"])
        self.assertEqual(failed["learn"]["id"], original["id"])
        self.assertEqual(failed["learn"]["recommendations"], original["recommendations"])
        self.assertEqual(failed["refresh"]["status"], "failed")

        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", return_value=({"topic": "No strong source", "recommendations": []}, {}, {"total_tokens": 4})
        ):
            empty = refresh_session_learn(self.db, session["id"])
        self.assertEqual(empty["learn"]["id"], original["id"])
        self.assertEqual(empty["learn"]["recommendations"], original["recommendations"])
        self.assertEqual(empty["refresh"]["status"], "empty")

    def test_successful_refresh_clears_an_older_failed_refresh_notice(self):
        _, session = self.completed_session_with_learn("refresh-clear-stale-failure")
        original = self.db.get_session(session["id"])["learn"]

        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", side_effect=LearnRequestError("mocked web failure")
        ):
            failed = refresh_session_learn(self.db, session["id"])

        self.assertEqual(failed["learn"]["id"], original["id"])
        self.assertEqual(failed["refresh"]["status"], "failed")
        failed_run_id = failed["refresh"]["id"]

        new_url = "https://example.org/recovered-refresh-source"
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web",
            return_value=(self.learn_result(new_url, "Recovered source"), self.learn_sources(new_url, "Recovered source"), {"total_tokens": 12}),
        ):
            recovered = refresh_session_learn(self.db, session["id"])

        current = self.db.get_session(session["id"])
        self.assertEqual(recovered["learn"]["recommendations"][0]["source_url"], new_url)
        self.assertIsNone(recovered["refresh"])
        self.assertEqual(current["learn"]["recommendations"][0]["source_url"], new_url)
        self.assertIsNone(current["learn_refresh"])
        self.assertEqual(self.db.get_learn_run(failed_run_id)["status"], "failed")

    def test_refresh_rejects_concurrent_attempts_for_the_same_completed_session(self):
        conversation, session = self.completed_session_with_learn("refresh-concurrent")
        context = self.db.learn_context(conversation["id"])
        pending = self.db.create_learn_refresh(session["id"], conversation["id"], context)

        with self.assertRaises(BlockingIOError):
            self.db.create_learn_refresh(session["id"], conversation["id"], context)

        self.db.fail_learn_run(pending["id"], "Test refresh stopped.")

    def test_refresh_rejects_a_session_that_is_not_complete(self):
        session = self.session("refresh-incomplete")

        with self.assertRaises(ValueError):
            refresh_session_learn(self.db, session["id"])

    def test_refresh_endpoint_returns_only_the_refreshed_learn_payload(self):
        _, session = self.completed_session_with_learn("refresh-http")
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        origin = f"http://127.0.0.1:{server.server_address[1]}"
        request = urllib.request.Request(
            f"{origin}/api/sessions/{session['id']}/learn/refresh", data=b"{}", method="POST", headers={"Content-Type": "application/json"}
        )
        refreshed_url = "https://example.org/http-refreshed"
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", return_value=(self.learn_result(refreshed_url), self.learn_sources(refreshed_url), {"total_tokens": 5})
        ):
            with urllib.request.urlopen(request) as response:
                body = json.load(response)
        self.assertEqual(body["session_id"], session["id"])
        self.assertEqual(body["learn"]["recommendations"][0]["source_url"], refreshed_url)
        self.assertEqual(set(body), {"session_id", "learn", "refresh"})

    def test_learn_history_is_session_chronological_and_ui_is_passive(self):
        earlier = self.session("learn-history-earlier", date="2026-09-02")
        later = self.session("learn-history-later", date="2026-09-03")
        for session in (earlier, later):
            run = self.db.create_learn_run(None, self.db.learn_context(), session["id"])
            self.db.save_learn_run(run["id"], self.learn_result(), self.learn_sources(), None, "test-model")
        history = self.db.list_learn_runs()
        self.assertEqual([run["session_id"] for run in history[:2]], [later["id"], earlier["id"]])
        self.assertEqual(history[0]["session_date"], "2026-09-03")
        self.assertEqual(self.db.get_session(later["id"])["learn"]["session_id"], later["id"])
        script = (ROOT / "src" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn("Learning recommendations will appear here after you create a daily plan.", script)
        self.assertIn("What ACC surfaced.", script)
        self.assertIn("Looking for cited sources", script)
        self.assertIn("data-learn-retry-panel", script)
        self.assertIn("data-learn-retry-error", script)
        self.assertIn("retryLearn(button.dataset.learnRetry, button)", script)
        self.assertIn("data-learn-refresh", script)
        self.assertIn("refreshSessionLearn(button.dataset.learnRefresh, button)", script)
        self.assertIn("/api/sessions/${sessionId}/learn/refresh", script)
        self.assertNotIn('id="learn-button"', script)
        self.assertNotIn('id="conversation-learn"', script)

    def test_existing_learn_database_migrates_to_session_linking(self):
        legacy_path = Path(self.temp.name) / "legacy-learn.sqlite3"
        legacy = sqlite3.connect(legacy_path)
        try:
            legacy.execute(
                "CREATE TABLE learn_runs (id TEXT PRIMARY KEY,conversation_id TEXT,status TEXT NOT NULL,topic TEXT,context_snapshot TEXT NOT NULL,model TEXT,api_usage TEXT,notice TEXT,diagnostic TEXT,created_at TEXT NOT NULL,completed_at TEXT)"
            )
            legacy.commit()
        finally:
            legacy.close()
        migrated = Database(legacy_path)
        with migrated.connect() as con:
            columns = {row["name"] for row in con.execute("PRAGMA table_info(learn_runs)")}
        self.assertIn("session_id", columns)
        self.assertIn("is_active", columns)
        self.assertIn("is_refresh", columns)

    def test_learn_rejects_uncited_source_and_persists_empty_or_failure_without_fake_results(self):
        with self.assertRaises(ValidationError):
            validate_learn_result(self.learn_candidates("https://unreturned.example/source"), self.learn_sources())
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", return_value=({"topic": "No strong source", "recommendations": []}, {}, None)
        ):
            empty = run_learn(self.db)
        self.assertEqual(empty["status"], "empty")
        self.assertEqual(empty["recommendations"], [])
        sessions_before = self.db.list_sessions()
        with patch("src.processing.ai_enabled", return_value=True), patch(
            "src.processing.call_learn_web", side_effect=LearnRequestError("offline provider failure")
        ):
            failed = run_learn(self.db)
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["recommendations"], [])
        self.assertEqual(self.db.list_sessions(), sessions_before)

    def test_discuss_learn_adds_external_context_without_turn_or_user_evidence(self):
        source_url = "https://example.org/primary-source"
        run = self.db.create_learn_run(None, self.db.learn_context())
        completed = self.db.save_learn_run(run["id"], self.learn_result(source_url), self.learn_sources(source_url), None, "test-model")
        item = completed["recommendations"][0]
        discussion = self.db.create_learn_discussion(item["id"])
        self.assertEqual(discussion["turns"], [])
        self.assertEqual(discussion["learn_items"][0]["source_url"], source_url)
        context = self.db.conversation_context(discussion["id"])
        self.assertEqual(context["learn_items"][0]["title"], "Primary source title")
        self.db.start_conversation_turn(discussion["id"], "I want to test whether this changes my paid offer.", "text")
        self.db.save_conversation_assistant_turn(discussion["id"], "What would change in the offer if you tested it?")
        session = finalize_conversation(self.db, discussion["id"])["session"]
        self.assertNotIn("Primary source title", session["raw_brain_dump"])
        self.assertEqual(session["raw_brain_dump"], "I want to test whether this changes my paid offer.")

    def test_voice_ui_keeps_drafts_and_requires_explicit_plan_confirmation(self):
        script = (ROOT / "src" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn('CONVERSATION_DRAFT_PREFIX = "acc-conversation-draft-v1:"', script)
        self.assertIn("saveConversationDraft(conversation.id", script)
        self.assertIn("clearConversationDraft(conversation.id)", script)
        self.assertIn("SpeechRecognition || window.webkitSpeechRecognition", script)
        self.assertIn('input_method: inputMethod', script)
        self.assertIn('const send = $("#voice-send");', script)
        self.assertIn('send.disabled = !(voiceState.input === "captured" && voiceState.transcript.trim() && !state.busy)', script)
        self.assertIn("let initialResponse = null;", script)
        self.assertIn("speakAssistantReply(initialResponse.response.reply)", script)
        self.assertIn("requestPlanConfirmation(conversation)", script)
        self.assertIn("Ready to turn what we've discussed so far into today's plan?", script)
        self.assertIn("You have an unsent thought.", script)
        self.assertIn("Create today's plan", script)
        self.assertNotIn("Finish conversation", script)
        self.assertIn("function updateSpeakerToggle()", script)
        self.assertIn("if (action === \"play-latest\") speakAssistantReply(latestAssistant.text, false);", script)
        self.assertNotIn("if (!enabled) stopSpeaking(); renderConversation(conversation);", script)
        self.assertIn('$("#speaker-stop")?.addEventListener("click", stopSpeaking);', script)
        self.assertIn('$("#speaker-replay")?.addEventListener("click", () => speakAssistantReply(latestAssistant?.text, false));', script)
        self.assertIn("restoreTranscriptScroll($(\".conversation-transcript\"), priorTranscriptScroll, transcriptIntent)", script)

if __name__ == "__main__":
    unittest.main()
