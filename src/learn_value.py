"""Question -> bounded answer -> feedback using existing append-only LEARN history."""
import json, uuid
from contextlib import contextmanager
from .posts import exact_fields, valid_id, valid_revision, valid_text
from .learn_context_sources import digest, canonical
from .learn_ai import wire_for, MODEL


def event_id(identity, stage):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "acc-learn-answer:"+identity+":"+stage))


class ValueLearn:
    def __init__(self, service, *, provider_for=None, owner_for=None):
        self.service = service
        self.provider_for = provider_for or (lambda: None)
        self.owner_for = owner_for or (lambda: "local")

    def availability(self):
        adapter = self.provider_for()
        status = adapter.availability(self.owner_for()) if adapter else {"enabled": False, "provider": "disabled", "model": MODEL}
        return {"version": 1, **status, "notice": "Ask a question; external answers require this exact request's approval." if status["enabled"] else
                "AI answers and live research are not activated. Saving a question is not a learning answer."}

    def history(self, state):
        requests, answers, feedback = {}, {}, {}
        for event in state["events"]:
            payload = event["payload"]
            if "learn_request_v1" in payload:
                item = payload["learn_request_v1"]
                requests[item["id"]] = {**item, "created_at": event["created_at"]}
            if "learn_answer_v1" in payload:
                item = payload["learn_answer_v1"]
                answers[item["id"]] = {**item, "created_at": event["created_at"]}
            if "learn_feedback_v1" in payload:
                item = payload["learn_feedback_v1"]; feedback[item["answer_id"]] = item
        result = []
        for identity, item in requests.items():
            answer = answers.get(identity, {**item, "status": "pending_or_interrupted", "answer": None,
                "notice": "No completed answer was saved. Opening this page never resends the request."})
            current = (state["source_state"] == "current" and item["source_hash"] == state["source"]["source_hash"]
                       and item["authorization_revision"] == state["permission"]["revision"])
            result.append({**answer, "usable": current, "feedback": feedback.get(identity)})
        return result

    def ask(self, data):
        exact_fields(data, {"id", "question", "source", "reviewed_source_hash", "allow_source"})
        valid_id(data["id"]); valid_text(data["question"], 3000)
        if type(data["allow_source"]) is not bool: raise ValueError("Use explicit private-source permission.")
        direct = data["source"] == {"type": "direct"}
        if direct:
            if data["reviewed_source_hash"] is not None or data["allow_source"]:
                raise ValueError("A direct question includes no prior private source or extra permission.")
            source_hash = self.service.preview({"source": {"type": "direct"}})["source_hash"]
        else:
            if not data["allow_source"]: raise PermissionError("Review and permit only the selected private words first.")
            source_hash = data["reviewed_source_hash"]
        return self.service.create({"id": data["id"], "question": data["question"], "known": "", "next_step": "",
            "source": data["source"], "reviewed_source_hash": source_hash, "allow_local": True})

    def follow_up(self, identity, data):
        exact_fields(data, {"id", "revision", "question"}); valid_text(data["question"], 3000)
        state = self.service.get(identity)
        if state["source_state"] != "current": raise PermissionError("Source permission changed; review privacy controls before continuing.")
        return self.service.record(identity, {"id": data["id"], "revision": data["revision"], "kind": "amend",
            "payload": {**state["current"], "question": data["question"]}})

    def _snapshot(self, con, identity, revision, authorization_revision):
        context = self.service._context(con, identity, revision, authorization_revision, [])
        # Exclude owner-wide context, titles/project metadata and unrelated timeline IDs.
        selected = [{k: t[k] for k in ("id", "conversation_id", "sequence", "created_at", "text")} for t in context["source"]["turns"]]
        state = self.service._state(con, identity)
        # Same activity only; prior AI output is labelled and never promoted to user facts.
        prior = [{"question": item["question"], "ai_answer": item["answer"]} for item in self.history(state)
                 if item["status"] == "complete" and item["usable"]][-2:]
        return {"question": context["question"], "self_reported_knowledge": context["self_reported_knowledge"],
                "desired_next_step": context["desired_next_step"], "selected_user_messages": selected,
                "source_identity": {"conversation_id": context["source"]["conversation_id"], "project_id": context["source"]["project_id"],
                    "source_hash": context["source"]["source_hash"]}, "prior_answers_in_this_activity": prior}

    def prepare(self, identity, data):
        exact_fields(data, {"revision", "authorization_revision"})
        with self.service.db.connect() as con:
            con.execute("BEGIN")
            context = self._snapshot(con, identity, data["revision"], data["authorization_revision"])
        wire = wire_for(context); adapter = self.provider_for()
        terms = adapter.policy.terms() if adapter else None
        boundary = {"owner": self.owner_for(), "activity_id": identity, "revision": data["revision"],
                    "authorization_revision": data["authorization_revision"], "context": context,
                    "wire_sha256": digest(json.loads(wire)), "terms": terms}
        return {"request_sha256": digest(boundary), "context": context, "request_bytes": len(wire),
                "model": MODEL, "availability": self.availability(), "exact_request": json.loads(wire),
                "privacy": "Only this question, its previously entered context, selected user messages and up to two saved AI answers from this activity. No other conversations, notes, BUILD, POSTS or memory. Search queries may be derived from this content. Responses storage is disabled (store:false), but provider abuse-monitoring retention may still apply; this is not zero-retention processing."}

    def _append(self, con, identity, request_id, stage, payload):
        state = self.service._state(con, identity)
        eid = event_id(request_id, stage)
        old = con.execute("SELECT activity_id,request_hash FROM learn_context_events WHERE id=?", (eid,)).fetchone()
        if old:
            if tuple(old) != (identity, digest(payload)): raise BlockingIOError("Event identity belongs to different answer data.")
            return
        from .contextual_learn import stamp
        con.execute("INSERT INTO learn_context_events VALUES(?,?,?,?,?,?,?)", (eid, identity, state["revision"]+1, digest(payload), "note", canonical(payload), stamp()))
        con.execute("UPDATE learn_context_activities SET revision=revision+1,updated_at=? WHERE id=? AND revision=?", (stamp(), identity, state["revision"]))

    def answer(self, identity, data):
        exact_fields(data, {"id", "revision", "authorization_revision", "request_sha256", "allow_external"})
        valid_id(data["id"]); valid_revision(data["revision"]); valid_revision(data["authorization_revision"])
        if data["allow_external"] is not True: raise PermissionError("Approve this exact external request before transmission.")
        state = self.service.get(identity)
        previous = next((a for a in state["answers"] if a["id"] == data["id"]), None)
        if previous:
            if previous["request_sha256"] != data["request_sha256"]: raise BlockingIOError("Answer identity belongs to another request.")
            if not previous["usable"]: raise BlockingIOError("Permission changed; this saved request cannot be reused.")
            return state
        adapter = self.provider_for()
        if not adapter or not adapter.availability(self.owner_for())["enabled"]:
            raise PermissionError("LEARN AI/research is disabled. No credential was read and nothing was sent.")
        prepared = self.prepare(identity, {k: data[k] for k in ("revision", "authorization_revision")})
        if prepared["request_sha256"] != data["request_sha256"]: raise BlockingIOError("Question, source selection or authorization changed; review the new exact request.")
        context = prepared["context"]
        with self.service.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            state = self.service._state(con, identity)
            if any(a["id"] == data["id"] for a in self.history(state)):
                raise BlockingIOError("This answer request was already saved; reopen it without retrying.")
            if self._snapshot(con, identity, data["revision"], data["authorization_revision"]) != context:
                raise BlockingIOError("Question or selected source changed before reservation.")
            request = {"id": data["id"], "request_sha256": data["request_sha256"], "question": context["question"],
                       "authorization_revision": data["authorization_revision"], "source_hash": context["source_identity"]["source_hash"],
                       "provenance": context["selected_user_messages"], "owner": self.owner_for(), "model": MODEL}
            self._append(con, identity, data["id"], "pending", {"text": "Explicit LEARN answer request pending; reopening never resends.", "learn_request_v1": request})
        def check(con):
            fresh = self._snapshot(con, identity, data["revision"]+1, data["authorization_revision"])
            if fresh != context: raise BlockingIOError("Question, source or permission changed while the request was pending.")
        @contextmanager
        def source_fence():
            with self.service.db.connect() as con:
                con.execute("BEGIN IMMEDIATE"); check(con)
                yield
        try:
            result = adapter.execute(self.owner_for(), data["id"], wire_for(context), source_fence)
            with adapter.authorized():
                with self.service.db.connect() as con:
                    con.execute("BEGIN IMMEDIATE"); check(con)
                    completed = {**request, "status": "complete", "answer": result, "notice": result["evidence_notice"]}
                    self._append(con, identity, data["id"], "complete", {"text": result["knowledge_gap"], "learn_answer_v1": completed})
        except Exception:
            # Retain only a failure receipt, never an unapproved or stale output/body.
            with self.service.db.connect() as con:
                con.execute("BEGIN IMMEDIATE")
                failed = {**request, "status": "failed", "answer": None,
                          "notice": "No answer was saved: provider failure, invalid evidence, changed question or withdrawn permission. No automatic retry; the reserved attempt may be spent."}
                self._append(con, identity, data["id"], "failed", {"text": failed["notice"], "learn_answer_v1": failed})
        return self.service.get(identity)

    def feedback(self, identity, data):
        exact_fields(data, {"id", "revision", "answer_id", "verdict", "reason"})
        valid_id(data["id"]); valid_id(data["answer_id"]); valid_revision(data["revision"])
        if data["verdict"] not in {"valuable", "not_valuable"}: raise ValueError("Choose Valuable or Not valuable.")
        if data["reason"] != "": valid_text(data["reason"], 3000)
        with self.service.db.connect() as con:
            con.execute("BEGIN IMMEDIATE"); state = self.service._state(con, identity)
            prior = con.execute("SELECT activity_id,payload_json FROM learn_context_events WHERE id=?", (event_id(data["id"], "feedback"),)).fetchone()
            payload = {"text": "Founder feedback: "+data["verdict"], "learn_feedback_v1": {k: data[k] for k in ("answer_id", "verdict", "reason")}}
            if prior:
                if prior[0] != identity or json.loads(prior[1]) != payload: raise BlockingIOError("Feedback identity changed.")
            else:
                if state["revision"] != data["revision"]: raise BlockingIOError("Learning history changed; reload before saving feedback.")
                if not any(a["id"]==data["answer_id"] and a["status"]=="complete" for a in self.history(state)):
                    raise ValueError("Judge a completed answer, not a saved question or unavailable provider.")
                self._append(con, identity, data["id"], "feedback", payload)
        return self.service.get(identity)
