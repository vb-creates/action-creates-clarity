"""Bounded, deterministic retrieval of V2 user statements; no inferred profile."""

import json
import re
import unicodedata


MAX_CONTEXT_BYTES = 24000
MAX_RECENT_BYTES = 14000
MAX_HISTORY_BYTES = 8000
MAX_SOURCE_BYTES = 2000
MAX_RECENT_TURNS = 12
MAX_HISTORY_ITEMS = 8
MAX_CANDIDATES = 64
MAX_QUERY_TERMS = 24
RECALL_ONLY_TERMS = set("""resume continu pick back leave off previous previously earlier last
conversation discussion question remember recall told asked saved topic""".split())

STOP_WORDS = set("""a an and are as at be been but by can could did do does for from had has have
he her here him his how i if in is it its just me more my no not of on or our please really she
so some tell than that the their them then there these they thing things this those to us was we
were what when where which who why will with would you your about after again also before being
feel felt get going know let like most much now one only say said something talk talking think
thought through today want way well yes yesterday revisit return discuss discussing longer anymore""".split())
UPDATE_PATTERN = re.compile(
    r"\b(?:correction|i was wrong|i meant|i retract|i take back|no longer|not anymore|"
    r"instead|now (?:prefer|want|enjoy|like)|used to|i (?:am|was|do|did) not|"
    r"i don['’]t|i['’]m not|not true|changed my mind|not .{0,60}\bbut)\b", re.I,
)


def byte_size(value):
    return len(json.dumps(value, ensure_ascii=False).encode("utf-8"))


def term_spans(text):
    for match in re.finditer(r"[^\W_]+", text, re.UNICODE):
        word = unicodedata.normalize("NFKC", match.group()).casefold()
        if len(word) < 3 or word in STOP_WORDS or word.isdecimal():
            continue
        # Small, explicit English inflection rules, not semantic/embedding search.
        if word.isascii():
            if word.endswith("ings") and len(word) > 6:
                word = word[:-4]
            elif word.endswith("ing") and len(word) > 5:
                word = word[:-3]
            elif word.endswith("s") and not word.endswith(("ss", "us")) and len(word) > 4:
                word = word[:-1]
        yield word, match.start()


def query_terms(turns):
    users = [turn for turn in turns if turn["speaker"] == "user"]
    if not users:
        return set()
    latest = users[-1]["text"]
    # Recall wording is not a topic. It must not import unrelated conversations
    # or consume the candidate/query budget before meaningful terms compete.
    terms = list(dict.fromkeys(term for term, _ in term_spans(latest) if term not in RECALL_ONLY_TERMS))
    # Short continuations may refer to the previous user topic, never AI prose.
    if not terms and re.fullmatch(r"[\s.!?]*(?:tell me more|go on|continue|what else)[\s.!?]*", latest, re.I) and len(users) > 1:
        terms = list(dict.fromkeys(term for term, _ in term_spans(users[-2]["text"]) if term not in RECALL_ONLY_TERMS))
    return set(terms[:MAX_QUERY_TERMS])


def requests_prior_exchange(turns):
    """Explicit, conservative English recall cues; never infer intent from AI text."""
    users = [turn for turn in turns if turn["speaker"] == "user"]
    if not users:
        return False
    text = users[-1]["text"]
    if re.search(r"\b(?:do not|don't|don’t|never)\b", text, re.I):
        return False
    return bool(re.search(
        r"\b(?:resume|revisit|continue|pick up|return to|go back|where did we leave off|"
        r"(?:previous|earlier|last) (?:conversation|discussion|question))\b", text, re.I,
    ))


def with_historical_reply(context, parent, reply):
    """Optionally add ONE last reply, spending existing history slots and bytes.

    The database must prove it is the last adjacent reply in a valid other V2
    thread. Assistant text never joins the user-evidence/reconciliation pool.
    Omit optional advice before displacing user evidence or exceeding a budget.
    """
    if (parent["speaker"] != "user" or parent["evidence_status"] != "unreviewed_user_statement"
            or reply["speaker"] != "assistant" or reply["conversation_id"] != parent["conversation_id"]
            or reply["sequence"] != parent["sequence"] + 1):
        raise ValueError("Historical reply does not match its user source")
    history = context["historical_user_statements"]
    if len(history) >= MAX_HISTORY_ITEMS:
        return context
    record = statement(reply, set(), latest=True)
    record["in_reply_to"] = source_ref(parent)
    record["relation"] = "last_saved_reply_in_source_conversation"
    replies = [record]
    if sum(byte_size(items) for items in (history, context.get("personal_discoveries", []), replies)) > MAX_HISTORY_BYTES:
        return context
    candidate = {**context, "historical_assistant_replies": replies}
    if byte_size(candidate) > MAX_CONTEXT_BYTES:
        return context
    return candidate


def source_ref(item):
    return {key: item[key] for key in ("conversation_id", "turn_id", "sequence", "created_at")}


def newer(left, right):
    if left["conversation_id"] == right["conversation_id"]:
        return left["sequence"] > right["sequence"]
    # Tied timestamps across threads do not establish a correction's chronology.
    return left["created_at"] > right["created_at"]


def possible_update(text):
    # Topic-change requests and questions are not new personal evidence. Require
    # a first-person report in the same declarative sentence as the update cue.
    for sentence in re.findall(r"[^.!?।？؟]+[.!?।？؟]?", text):
        if sentence.rstrip().endswith(("?", "？", "؟")):
            continue
        if re.match(r"\s*(?:(?:actually|instead|correction)[,:]?\s+)?(?:can|could|would|let|please|shall|what|why|how|tell)\b", sentence, re.I):
            continue
        claim = _personal_claim(sentence)
        if claim and claim[0] in {"decision", "plan"}:
            # Both polarities compete by recency: many older negative plans
            # must not crowd a later positive decision out of bounded recall.
            return True
        if re.search(r"\b(?:i|we|my|our)\b", sentence, re.I) and UPDATE_PATTERN.search(sentence):
            return True
    return False


def _personal_claim(sentence):
    """Recognize only simple, unconditional claims; otherwise retain both sources."""
    text = unicodedata.normalize("NFKC", sentence).casefold().replace("’", "'").strip()
    if text.endswith(("?", "？", "؟")) or re.search(
        r"\b(?:if|unless|except|but|maybe|perhaps|might|could|would|sometimes|less|more)\b", text,
    ):
        return None
    text = re.sub(r"^(?:actually|correction)[,:]?\s+", "", text)
    text = text.replace("i'm ", "i am ").replace("i don't ", "i do not ")
    # Narrow first-person decisions/plans only. Compare the complete action in
    # order, including objects, negation and qualifiers; keyword overlap cannot
    # establish that two intentions are the same. Plans never cancel decisions.
    for family, pattern in (
        ("decision", r"i (?:have )?(?:now )?decided (?P<negative>not )?to\s+(?P<action>[^.!?।]+)[.!।]?"),
        ("plan", r"i (?P<negative>no longer |do not |never )?(?:now )?plan (?P<not_to>not )?to\s+(?P<action>[^.!?।]+)[.!।]?"),
    ):
        decision = re.fullmatch(pattern, text)
        if decision:
            action = decision["action"]
            # Quotes, uncertain wording and compound actions require judgment;
            # preserve both sources instead of broadening a recorded decision.
            if re.search(r"[\"“”'‘’;:,]|\b(?:and|or|probably|possibly|apparently)\b", action):
                return None
            if decision["negative"] and decision.groupdict().get("not_to"):
                return None  # Withdrawing a negative plan is not a positive plan.
            negative = bool(decision["negative"] or decision.groupdict().get("not_to"))
            return family, negative, " ".join(action.split())
    text = re.sub(r"^i am (not )?(?:scared|afraid|worried)\b",
                  lambda match: "i " + ("do not " if match[1] else "") + "worry", text)
    match = re.fullmatch(
        r"i (?:now )?(?P<negative>do not |did not |no longer |never )?"
        r"(?P<verb>worry|fear|enjoy|love|like|want)\b(?P<body>[^.!?।]+)[.!।]?", text,
    )
    if not match:
        return None
    verb, body = match["verb"], match["body"]
    if verb == "want":
        action = re.match(r"\s+to (sell|share)\b(.*)", body)
        if not action:
            return None
        family, body = "intent_" + action[1], action[2]
    else:
        family = "concern" if verb in {"worry", "fear"} else "enjoyment"
    topics = {word for word, _ in term_spans(body)}
    if family == "concern":
        # Judgment wording may vary while the concrete topic (e.g. drawings)
        # stays the same. Do not generalize a correction to other named topics.
        topics -= {"people", "judge", "judgment", "judgement"}
    return (family, bool(match["negative"]), topics) if topics else None


def _supersession_scope(older, update, *, contradictory=True):
    """Keyword overlap/update cues alone never prove a personal claim obsolete."""
    if older["text_truncated"] or update["text_truncated"]:
        return None
    # An exact, standalone, user-authored retraction can target any whole message.
    retraction = (r'^\s*(?:correction[,:]?\s+)?i (?:retract|take back) '
                  r'(?:my statement\s*:\s*)?["“]' + re.escape(older["text"].strip()) + r'["”]\s*[.!]?\s*$')
    if re.fullmatch(retraction, update["text"], re.I):
        return "full"
    old_sentences = re.findall(r"[^.!?।？؟]+[.!?।？؟]?", older["text"])
    old_claims = [_personal_claim(sentence) for sentence in old_sentences]
    new_claims = [_personal_claim(sentence) for sentence in re.findall(r"[^.!?।？؟]+[.!?।？؟]?", update["text"])]
    contradicted = [bool(claim and any(
        other and claim[0] == other[0] and (not contradictory or claim[1] != other[1]) and claim[2] == other[2]
        for other in new_claims
    )) for claim in old_claims]
    if contradicted and all(contradicted):
        return "full"
    return "partial" if any(contradicted) else None


def statement(row, query, *, latest=False):
    text = row["text"]
    start = 0
    if len(text.encode("utf-8")) > MAX_SOURCE_BYTES:
        matches = [pos for word, pos in term_spans(text) if word in query]
        # Keep the end of the latest message (often a correction or stop request).
        if latest:
            excerpt = text.encode("utf-8")[-MAX_SOURCE_BYTES:].decode("utf-8", errors="ignore")
            start = len(text) - len(excerpt)
        else:
            start = max(0, (matches[-1] if matches else 0) - 200)
            excerpt = text[start:].encode("utf-8")[:MAX_SOURCE_BYTES].decode("utf-8", errors="ignore")
    else:
        excerpt = text
    user = row["speaker"] == "user"
    return {
        "conversation_id": row["conversation_id"], "turn_id": row["id"],
        "sequence": row["sequence"], "created_at": row["created_at"],
        "speaker": row["speaker"], "text": excerpt,
        "text_start": start, "text_end": start + len(excerpt), "text_truncated": excerpt != text,
        "provenance": "user_statement" if user else "assistant_suggestion_not_user_fact",
        "evidence_status": "unreviewed_user_statement" if user else "unconfirmed_assistant_suggestion",
        "possible_update": user and possible_update(excerpt),
    }


def conversation_context(conversation, history=(), *, retrieval_available=False, reviewed_discoveries=(), review_epoch=0, recall_recent=False):
    """Stream matching candidates; serialize only exact attributed, bounded excerpts."""
    turns = conversation["turns"][-MAX_RECENT_TURNS:]
    history_budget = MAX_HISTORY_BYTES - (byte_size(reviewed_discoveries) if reviewed_discoveries else 0)
    query = query_terms(turns)
    # A short follow-up often refers to the user's previous topic. Never infer
    # that topic from assistant prose or carry it across an explicit topic change.
    latest=turns[-1]["text"] if turns else ""
    followup=bool(recall_recent and len(latest)<=300 and re.search(
        r"\b(?:what(?:'s| is)? next|what should|how do|help me|don.t you know|don.t yuo know|continue|go on)\b",latest,re.I)
        and not re.search(r"\b(?:change (?:the )?(?:topic|subject)|different topic|stop|instead talk|forget that)\b",latest,re.I))
    if followup:
        prior=[t for t in turns[:-1] if t["speaker"]=="user"][-2:]
        terms=list(sorted(query))
        for turn in reversed(prior):
            terms.extend(term for term,_ in term_spans(turn["text"]) if term not in RECALL_ONLY_TERMS)
        query=set(list(dict.fromkeys(terms))[:MAX_QUERY_TERMS])
    overview=bool(recall_recent and turns and re.search(r"\b(?:where (?:were|are) we|what (?:should|do) (?:we|i) (?:do|work on)|priorities|what.*(?:built|building|build|working on))\b",turns[-1]["text"],re.I))
    broad_overview=overview and not (query - {"should","work","prioritie","priority","build","built","working"})
    recent = []
    for index, turn in enumerate(turns):
        row = {**turn, "conversation_id": conversation["id"]}
        recent.append(statement(row, query, latest=index == len(turns) - 1))
    # Prefer keeping the latest exchange when size, rather than count, is limiting.
    while byte_size(recent) > MAX_RECENT_BYTES:
        recent.pop(0)
    window_ids = {turn["id"] for turn in turns}
    window_candidates = {}
    candidates = []
    updates = {}
    directions = {}

    def rank(item):
        # Within explicit updates, newest first prevents older high-overlap
        # corrections from crowding out the latest correction under a tight cap.
        return (item["possible_update"], item["created_at"] if item["possible_update"] else "",
                item["turn_id"] in directions,
                len(item["_matches"]), item["created_at"],
                item["conversation_id"], item["sequence"], item["turn_id"])

    for row in history if query or overview else ():
        if row["speaker"] != "user":
            continue
        matches = query & {word for word, _ in term_spans(row["text"])}
        if not matches and not broad_overview:
            continue
        item = statement(row, query)
        # Preserve at most two relevant user-stated directions in the existing
        # history budget. They are original quotes, never inferred profiles.
        if recall_recent and matches and re.search(r"\b(?:my (?:goal|priority)|i (?:want|need|decided)|i.ve decided)\b",item["text"],re.I):
            directions[item["turn_id"]]=item
            ordered=sorted(directions.values(),key=lambda d:(d["created_at"],d["sequence"],d["turn_id"]),reverse=True)[:2]
            directions={d["turn_id"]:d for d in ordered}
        # The excerpt itself must contain a matching term, not just an omitted part.
        item["_matches"] = query & {word for word, _ in term_spans(item["text"])}
        if not item["_matches"] and not broad_overview:
            continue
        if row["id"] in window_ids:
            # Keep at most twelve window candidates separately. A later size
            # omission must not make a source irretrievable or crowd out history.
            window_candidates[row["id"]] = item
            continue
        candidates.append(item)
        candidates.sort(key=rank, reverse=True)
        del candidates[MAX_CANDIDATES:]
        if item["possible_update"] and not item["text_truncated"]:
            for term in item["_matches"]:
                if (term not in updates or newer(item, updates[term])
                        or item["created_at"] == updates[term]["created_at"] and rank(item) > rank(updates[term])):
                    updates[term] = item

    # Retain the newest explicit update per query term even if other matches rank higher.
    pool = {item["turn_id"]: item for item in [*candidates, *updates.values(), *window_candidates.values(), *directions.values()]}

    def select_history(recent_records):
        included_ids = {item["turn_id"] for item in recent_records}
        historical = []
        for item in sorted(pool.values(), key=rank, reverse=True):
            if item["turn_id"] in included_ids:
                continue
            record = {key: value for key, value in item.items() if not key.startswith("_")}
            record["matched_terms"] = sorted(item["_matches"])
            if len(historical) < MAX_HISTORY_ITEMS and byte_size([*historical, record]) <= history_budget:
                historical.append(record)
        return historical

    # A hint is not proof. Suppress only matching, clearly contradicted claims;
    # retain independent boundaries and uncertain statements with their sources.
    def reconcile(recent_records, historical):
        users = [item for item in recent_records + historical if item["speaker"] == "user"]
        order = lambda item: (item["created_at"], item["sequence"], item["turn_id"])
        active, corrections = [], {}
        # Newest first: a withdrawn/intermediate correction must not suppress an
        # earlier source or become an attribution link after it is omitted.
        for item in sorted(users, key=order, reverse=True):
            relevant = [update for update in active if newer(update, item)
                        and _supersession_scope(item, update, contradictory=False)]
            update = max(relevant, key=order) if relevant else None
            scope = _supersession_scope(item, update) if update else None
            if scope:
                corrections[item["turn_id"]] = (update, scope)
            else:
                active.append(item)

        retained = []
        for item in historical:
            update, scope = corrections.get(item["turn_id"], (None, None))
            if update is None:
                retained.append(item)
            elif scope == "partial":
                retained.append({**item, "evidence_status": "possibly_outdated_user_statement",
                                 "supersession_scope": "partial", "superseded_by": source_ref(update)})
        if byte_size(retained) > history_budget:
            # Optional partial-conflict annotations must not cost a saved source
            # or exceed its budget. Both original reports remain available.
            originals = {item["turn_id"]: item for item in historical}
            retained = [originals[item["turn_id"]] for item in retained]
        annotated = []
        for item in recent_records:
            record = dict(item)
            update, scope = corrections.get(item["turn_id"], (None, None))
            if update:
                record["evidence_status"] = "possibly_outdated_user_statement"
                record["superseded_by"] = source_ref(update)
                record["supersession_scope"] = scope
            annotated.append(record)
        return annotated, retained

    # If annotations force another omission, recompute against only the actually
    # supplied sources; no correction pointer may refer to an omitted excerpt.
    while True:
        historical = select_history(recent)
        annotated, retained = reconcile(recent, historical)
        if byte_size(annotated) <= MAX_RECENT_BYTES:
            recent = annotated
            break
        recent.pop(0)
    context = {
        "recent_turns": recent, "historical_user_statements": retained,
        "context_limits": {
            "maximum_turns": MAX_RECENT_TURNS,
            "older_turns_omitted": conversation.get("turn_count", len(conversation["turns"])) - len(recent),
            "cross_session_memory": any(item["conversation_id"] != conversation["id"] for item in retained),
            "retrieval_available": retrieval_available,
            "max_context_utf8_bytes": MAX_CONTEXT_BYTES, "max_recent_utf8_bytes": MAX_RECENT_BYTES,
            "max_history_utf8_bytes": history_budget, "max_history_items": MAX_HISTORY_ITEMS,
            "discovery_review_epoch": review_epoch,
            "candidate_limit": MAX_CANDIDATES, "query_term_limit": MAX_QUERY_TERMS,
            "selection": "explicit_updates_then_user_direction_then_keyword_overlap_then_recency" if recall_recent else "explicit_updates_then_keyword_overlap_then_recency",
            "followup_uses_prior_user_topic":followup,
        },
    }
    if reviewed_discoveries:
        context["personal_discoveries"] = list(reviewed_discoveries)
    # Fixed metadata + the two independent budgets fit beneath MAX_CONTEXT_BYTES.
    if byte_size(context) > MAX_CONTEXT_BYTES:
        raise ValueError("Brain Dump context exceeds its size budget")
    return context
