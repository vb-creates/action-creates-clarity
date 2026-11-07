"""Phase 1: mocked providers and disposable sources only."""
import copy
import io
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import test_posts as writing
from src.db import Database
from src.posts import WritingStore
from src import writing_generation as generation
from src.server import make_handler

SOURCE = ("I spent an hour sketching before I knew what I wanted to build.\n"
          "One tester missed the save button, so I moved it beside the editor.\n"
          "I stopped refreshing the numbers and went for a walk.")
LINES = SOURCE.split("\n")


def output():
    return {"outcome": "ready", "explanation": "", "posts": [
        {"text": line, "source_quote": line, "angle": angle}
        for line, angle in zip(LINES, ["Starting with uncertainty", "A specific usability change", "Choosing a break"])
    ]}


class ShortPostTests(unittest.TestCase):
    start_server = writing.WritingTests.start_server
    request = writing.WritingTests.request

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Database(Path(self.tmp.name) / "writing.sqlite3")
        self.db.create_session({"id": "voice-source", "date": "2026-10-21", "title": "Synthetic selected source",
                                "raw_brain_dump": SOURCE + "\nPrivate unselected sentence.", "networking_input": ""})
        self.provider = unittest.mock.Mock(return_value=output())
        self.service = generation.WritingGeneration(self.db, mock_provider=self.provider)
        self.store = WritingStore(self.db)

    def payload(self, **changes):
        return {"request_id": "request-one", "source": {"type": "daily_session", "session_id": "voice-source",
                "kind": "raw_session", "quote": SOURCE}, "guidance": "Keep my uncertainty.", "allow_external": True, **changes}

    def counts(self):
        with self.db.connect() as con:
            return tuple(con.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
                         for table in ("writing_generation_batches", "content_candidates", "writing_drafts"))

    def test_permission_source_and_context_boundaries(self):
        for permission in (False, 1, "true", None, [], {}):
            with self.subTest(permission=permission), self.assertRaises(ValueError):
                self.service.generate(self.payload(allow_external=permission))
        for source in (
            {"type": "brain_dump_v2", "session_id": "voice-source", "kind": "raw_session", "quote": SOURCE},
            {"type": "daily_session", "session_id": "voice-source", "kind": "assistant", "quote": SOURCE},
            {"type": "daily_session", "session_id": "voice-source", "kind": "raw_session", "quote": "Invented words"},
            {"type": "daily_session", "session_id": "voice-source", "kind": "raw_session", "quote": SOURCE, "history": True},
        ):
            with self.subTest(source=source), self.assertRaises(ValueError):
                self.service.generate(self.payload(source=source))
        self.provider.assert_not_called()
        self.assertEqual(self.counts(), (0, 0, 0))
        with patch.object(self.db, "context", side_effect=AssertionError("No daily context")), patch.object(
            self.db, "conversation_context", side_effect=AssertionError("No conversation context")), patch.object(
            self.db, "connected_context_for_project", side_effect=AssertionError("No connected context")):
            batch = self.service.generate(self.payload())
        source, guidance = self.provider.call_args.args
        self.assertEqual(source["quote"], SOURCE)
        self.assertNotIn("Private unselected", json.dumps(source))
        self.assertEqual(guidance, "Keep my uncertainty.")
        self.assertEqual(batch["status"], "complete")

    def test_provider_payload_is_only_authorized_source_and_guidance(self):
        selected = generation.resolve_source(self.db, self.payload()["source"])
        reply = {"status": "completed", "output": [{"content": [{"type": "output_text", "text": json.dumps(output())}]}]}
        with patch.dict("os.environ", {"OPENAI_API_KEY": "synthetic-test-only"}), patch(
            "src.writing_generation.urllib.request.urlopen", return_value=io.StringIO(json.dumps(reply))
        ) as opened:
            generated = generation.call_writing_provider(selected, "Use simple words.")
        request = opened.call_args.args[0]
        body = json.loads(request.data)
        user = json.loads(body["input"][1]["content"])
        self.assertEqual(set(user), {"authorized_source", "writing_guidance"})
        self.assertEqual(user["authorized_source"], selected)
        self.assertNotIn("Private unselected", request.data.decode())
        self.assertFalse(body["store"])
        self.assertEqual(generated, output())
        self.assertEqual(opened.call_args.kwargs["timeout"], 60)

    def test_ai_and_mock_modes_are_server_assigned_and_not_session_inferred(self):
        with self.db.connect() as con:
            con.execute("UPDATE daily_sessions SET mode='ai' WHERE id='voice-source'")
        mock = self.service.generate(self.payload())
        draft = self.store.get(mock["items"][0]["draft_id"])
        self.assertEqual(draft["candidate_mode"], "offline")
        self.assertIn("NOT AI-written", draft["candidate_rationale"])
        with patch("src.writing_generation.ai_enabled", return_value=True), patch(
            "src.writing_generation.call_writing_provider", return_value=output()
        ):
            live_stub = generation.WritingGeneration(self.db).generate(self.payload(request_id="stubbed-ai"))
        self.assertEqual(live_stub["provider"], "ai")
        self.assertEqual(self.store.get(live_stub["items"][0]["draft_id"])["candidate_mode"], "ai")

    def test_insufficient_material_is_honest_and_retry_does_not_generate(self):
        self.provider.return_value = {"outcome": "insufficient", "explanation": "Only one idea is supported.", "posts": []}
        batch = self.service.generate(self.payload())
        self.assertEqual((batch["status"], batch["items"]), ("insufficient", []))
        self.assertEqual(self.service.generate(self.payload()), batch)
        self.assertEqual(self.provider.call_count, 1)
        self.assertEqual(self.counts(), (1, 0, 0))

    def test_output_validation_rejects_ungrounded_overlong_repeated_and_invalid_batches(self):
        invalid = []
        for count in (0, 1, 2, 6):
            result = output()
            result["posts"] = (result["posts"] * 2)[:count]
            invalid.append(result)
        for mutation in (
            lambda r: r["posts"][0].update(source_quote="Private unselected sentence."),
            lambda r: r["posts"][0].update(text="😀" * 141),
            lambda r: r["posts"][0].update(text="bad\x00text"),
            lambda r: r["posts"][0].update(unexpected="field"),
            lambda r: r["posts"][1].update(text=r["posts"][0]["text"].upper() + "!"),
            lambda r: r["posts"][1].update(angle=r["posts"][0]["angle"]),
            lambda r: r.update(outcome="insufficient"),
            lambda r: r.update(posts="not an array"),
        ):
            result = output(); mutation(result); invalid.append(result)
        for index, result in enumerate(invalid):
            with self.subTest(index=index):
                self.provider.return_value = result
                batch = self.service.generate(self.payload(request_id=f"invalid-{index}"))
                self.assertEqual((batch["status"], batch["items"]), ("failed", []))
        self.assertEqual(self.counts()[1:], (0, 0))

    def test_three_and_five_posts_are_supported(self):
        self.assertEqual(len(self.service.generate(self.payload())["items"]), 3)
        with self.db.connect() as con:
            extra = "I wrote down the question before asking for advice.\nI deleted a feature I could not explain."
            con.execute("INSERT INTO daily_sessions(id,date,title,raw_brain_dump,networking_input,created_at) VALUES(?,?,?,?,?,?)",
                        ("five", "2026-10-21", "Five synthetic ideas", SOURCE + "\n" + extra, "", "synthetic"))
        result = output()
        for index, line in enumerate(extra.split("\n")):
            result["posts"].append({"text": line, "source_quote": line, "angle": f"Extra idea {index}"})
        self.provider.return_value = result
        source = {"type": "daily_session", "session_id": "five", "kind": "raw_session", "quote": SOURCE + "\n" + extra}
        self.assertEqual(len(self.service.generate(self.payload(request_id="five", source=source))["items"]), 5)

    def test_concurrent_retries_have_one_provider_call_and_one_batch(self):
        entered, release = threading.Event(), threading.Event()
        def delayed(*args):
            entered.set()
            self.assertTrue(release.wait(5))
            return output()
        self.provider.side_effect = delayed
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(self.service.generate, self.payload())
            self.assertTrue(entered.wait(5))
            second = pool.submit(self.service.generate, self.payload())
            pending = second.result(timeout=5)
            self.assertEqual(pending["status"], "pending")
            release.set()
            saved = first.result(timeout=5)
        self.assertEqual(self.service.generate(self.payload()), saved)
        self.assertEqual(self.provider.call_count, 1)
        self.assertEqual(self.counts(), (1, 3, 3))
        with self.assertRaises(BlockingIOError):
            self.service.generate(self.payload(guidance="Different authorized guidance."))

    def test_failed_provider_and_offline_mode_never_substitute_excerpts(self):
        self.provider.side_effect = RuntimeError("synthetic provider failure")
        failed = self.service.generate(self.payload())
        self.assertEqual(failed["status"], "failed")
        self.service.generate(self.payload())
        self.assertEqual(self.provider.call_count, 1)
        with patch("src.writing_generation.ai_enabled", return_value=False), patch(
            "src.writing_generation.call_writing_provider", side_effect=AssertionError("No provider")
        ):
            unavailable = generation.WritingGeneration(self.db).generate(self.payload(request_id="offline"))
        self.assertEqual(unavailable["status"], "unavailable")
        self.assertEqual(self.counts(), (2, 0, 0))

    def test_atomic_output_failure_leaves_no_partial_candidates_or_drafts(self):
        insert = WritingStore._insert
        calls = []
        def fail_second(con, record):
            calls.append(record)
            if len(calls) == 2:
                raise RuntimeError("Synthetic persistence failure")
            return insert(con, record)
        with patch.object(WritingStore, "_insert", side_effect=fail_second):
            batch = self.service.generate(self.payload())
        self.assertEqual(batch["status"], "failed")
        self.assertEqual(self.counts(), (1, 0, 0))

    def test_exact_edit_duplicate_export_and_restart_preserve_lineage(self):
        original_session = self.db.get_session("voice-source")
        batch = self.service.generate(self.payload())
        first, second = [self.store.get(item["draft_id"]) for item in batch["items"][:2]]
        saved = self.store.save(first["id"], {"text": "  My own revised words.\r\nStill uncertain. 😀\n", "revision": 1})
        with self.assertRaises(BlockingIOError):
            self.store.save(first["id"], {"text": "Stale", "revision": 1})
        duplicate = self.store.duplicate(first["id"], {"revision": 2})
        reopened_db = Database(self.db.path)
        reopened = WritingStore(reopened_db)
        self.assertEqual(reopened.get(first["id"]), saved)
        self.assertEqual(reopened.get(second["id"]), second)
        self.assertEqual(reopened.get(duplicate["id"]), duplicate)
        self.assertEqual(duplicate["candidate_rationale"], first["candidate_rationale"])
        self.assertEqual(duplicate["source_quote"], first["source_quote"])
        recovered = generation.WritingGeneration(reopened_db, mock_provider=self.provider).get(batch["id"])
        self.assertEqual(recovered["source"], batch["source"])
        self.assertEqual(recovered["guidance"], batch["guidance"])
        self.assertEqual(recovered["items"][0]["text"], saved["text"])
        exported = reopened_db.export()
        self.assertEqual(exported["writing_generations"][0], recovered)
        self.assertEqual(reopened_db.get_session("voice-source")["raw_brain_dump"], original_session["raw_brain_dump"])
        with reopened_db.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            with self.assertRaises(Exception):
                con.execute("UPDATE writing_generation_batches SET guidance='changed' WHERE id=?", (batch["id"],))

    def test_pending_request_survives_restart_without_automatic_provider_retry(self):
        self.provider.side_effect = KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            self.service.generate(self.payload())
        restarted = generation.WritingGeneration(Database(self.db.path), mock_provider=self.provider)
        self.assertEqual(restarted.get("request-one")["status"], "pending")
        self.assertEqual(restarted.generate(self.payload())["status"], "pending")
        self.assertEqual(self.provider.call_count, 1)
        self.provider.side_effect = None
        self.assertEqual(restarted.generate(self.payload(request_id="explicit-new-attempt"))["status"], "complete")

    def test_clarification_adapter_preserves_exact_user_answer(self):
        with self.db.connect() as con:
            con.execute("INSERT INTO session_clarifications(session_id,status,answer,requested_at) VALUES(?,?,?,?)",
                        ("voice-source", "answered", SOURCE, "synthetic"))
        request = self.payload()
        request["source"]["kind"] = "clarification"
        batch = self.service.generate(request)
        self.assertEqual(batch["source"]["kind"], "clarification")
        for item in batch["items"]:
            self.assertEqual(self.store.get(item["draft_id"])["source_kind"], "clarification")

    def test_dedicated_batches_do_not_change_the_daily_three_candidate_contract(self):
        from src.processing import process_session, SCHEMA
        before = self.db.get_session("voice-source")
        batch = self.service.generate(self.payload())
        self.assertEqual(self.db.get_session("voice-source"), before)
        with patch("src.processing.ai_enabled", return_value=False):
            daily = process_session(self.db, "voice-source")
        self.assertEqual(len(daily["posts"]), 3)
        self.assertEqual(SCHEMA["properties"]["posts"]["minItems"], 3)
        self.assertEqual(SCHEMA["properties"]["posts"]["maxItems"], 3)
        writing_ids = {item["candidate_id"] for item in batch["items"]}
        self.assertFalse(writing_ids & {post["id"] for post in daily["posts"]})
        self.assertEqual(len(self.service.get(batch["id"])["items"]), 3)

    def test_http_strict_validation_permission_idempotency_and_get_are_read_only(self):
        from http.server import ThreadingHTTPServer
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db, self.service))
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        self.addCleanup(lambda: (server.shutdown(), server.server_close(), thread.join(5)))
        path = "/api/writing-generation"
        for raw in ('{"request_id":"one","request_id":"two"}', '{"allow_external":NaN}'):
            self.assertEqual(self.request(server, path, raw=raw, method="POST")[0], 400)
        self.assertEqual(self.request(server, path, self.payload(allow_external=False))[0], 400)
        self.assertEqual(self.request(server, path, {**self.payload(), "history": True})[0], 400)
        self.assertEqual(self.request(server, path, self.payload(), headers={"Origin": "https://example.invalid"})[0], 403)
        self.assertEqual(self.request(server, "/api/sessions/voice-source/writing-generations")[0], 200)
        self.provider.assert_not_called()
        status, batch = self.request(server, path, self.payload())
        self.assertEqual((status, batch["status"]), (200, "complete"))
        self.assertEqual(self.request(server, path, self.payload())[1], batch)
        self.assertEqual(self.request(server, path, self.payload(guidance="changed"))[0], 409)
        self.assertEqual(self.request(server, path + "/request-one")[1], batch)
        self.assertEqual(self.request(server, "/api/sessions/voice-source/writing-generations")[1]["batches"], [batch])
        self.assertEqual(self.provider.call_count, 1)


if __name__ == "__main__":
    unittest.main()
