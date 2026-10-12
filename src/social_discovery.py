"""Evidence-backed discovery of new people, independent of any social-data provider."""

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import math
import re

from src.config import (social_anchor_comment_limit, social_anchor_handles, social_anchor_limit,
                        social_anchor_post_limit, social_candidate_limit, social_provider_name,
                        social_seed_handle)
from src.fixture_social_provider import FixtureSocialProvider
from src.socialdata_provider import SocialDataProvider
from src.social_provider import DiscoveredAccount, PostComment, RecentPost, SocialDiscoveryError

PROFILE_CACHE_AGE = timedelta(days=7)
POST_CACHE_AGE = timedelta(days=1)
ACTIVE_POST_AGE = timedelta(days=14)
# SocialData's timeline endpoint returns a page (typically about 20 posts).  Scan
# that first page before selecting the one to three posts that may open a
# commenter pool; otherwise a pinned or stale first item can prevent discovery.
ANCHOR_POST_SCAN_LIMIT = 20
MIN_ANCHOR_REPLY_COUNT = 20
MAX_SEARCHES = 3
SEARCH_LIMIT = 20
ENRICH_LIMIT = 15
POST_LIMIT = 3
DAN_KOE_HANDLE = "@thedankoe"
# The public timeline page is already bounded by the provider.  People V1
# considers only this small chronological window before saying Dan has no
# usable current conversation.
PEOPLE_ANCHOR_POST_SCAN_LIMIT = 3
PEOPLE_CANDIDATE_POST_SCAN_LIMIT = 10
STOP_WORDS = {
    "about", "after", "again", "also", "been", "because", "before", "being", "build", "could", "from",
    "have", "into", "just", "more", "most", "much", "only", "really", "some", "that", "their", "them",
    "then", "there", "these", "they", "this", "today", "want", "were", "what", "when", "with", "would",
    "your", "you", "will", "than", "where", "while", "which", "through", "around", "still", "good",
}
BUSINESS_SIGNALS = {
    "product or software": ("saas", "software", "startup", "start up", "app", "product", "products", "ai", "artificial intelligence", "founder", "founders", "indie hacker", "indiehacker", "building in public", "bootstrapp"),
    "customers or research": ("customer", "customers", "user research", "users", "onboarding", "validation", "market research", "customer interview", "user interview"),
    "offers or revenue": ("offer", "offers", "revenue", "sales", "selling", "marketing", "consulting", "consultant", "freelance", "client", "clients", "pricing", "monetiz", "business model"),
    "creator business": ("newsletter", "audience", "creator", "content strategy", "digital product", "digital products", "course", "community", "distribution"),
    "independent business": ("entrepreneur", "entrepreneurship", "solopreneur", "solo founder", "one person business", "agency", "ecommerce", "e commerce"),
}
ENGAGEMENT_PATTERNS = ("follow for follow", "follow back", "like comment repost", "like and comment", "comment and repost", "comment below", "giveaway", "dm me for", "engagement pod")
IRRELEVANT_PATTERNS = ("anime", "manga", "fantasy", "kpop", "football", "soccer", "cricket", "fandom", "meme", "memes", "stan account", "celebrity news")
MOTIVATION_PATTERNS = ("daily motivation", "motivational quotes", "positive vibes", "inspirational quotes", "preacher")
PREFIX_SIGNALS = {"bootstrapp", "monetiz"}
GENERIC_COMMENT_PATTERNS = (
    "great insights", "great insight", "absolutely agree", "this is so powerful",
    "couldn't have said it better", "could not have said it better", "thanks for sharing",
    "so true", "well said", "love this", "100%", "100 percent",
)
ENGAGEMENT_COMMENT_PATTERNS = ENGAGEMENT_PATTERNS + (
    "follow me", "check out my", "link in bio", "drop a follow", "dm for",
)


@dataclass
class DiscoveryOutcome:
    status: str
    notice: str
    recommendations: list[dict]
    queries: list[str]
    diagnostic: dict = field(default_factory=dict)


@dataclass
class DiscoveryTrace:
    """Keep bounded, payload-free progress for a failed local discovery run."""

    stage: str = "provider_configuration"
    anchor_handle: str | None = None
    diagnostic: dict = field(default_factory=dict)


class DiscoveryRuntimeError(SocialDiscoveryError):
    """A sanitized discovery failure that leaves the core session untouched."""

    def __init__(self, kind, trace, cause):
        self.kind = kind
        self.diagnostic = {
            **trace.diagnostic,
            "failure": {
                "kind": kind,
                "stage": trace.stage,
                "anchor_handle": trace.anchor_handle,
                "exception_type": type(cause).__name__[:80],
                "message": "Discovery stopped before it could finish.",
            },
        }
        super().__init__(str(cause) if kind == "configuration_error" else "People discovery stopped before it could finish.")


ANCHOR_REJECTION_DIAGNOSTIC_KEYS = {
    "reply": "reply_posts_excluded",
    "repost": "reposts_excluded",
    "url_only": "url_only_posts_excluded",
    "low_reply_activity": "low_reply_activity_posts_excluded",
    "missing_date": "missing_date_posts_excluded",
}


def utcnow():
    return datetime.now(timezone.utc)


def parse_time(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


def handle_key(handle):
    return handle.lstrip("@").casefold()


def terms(text):
    return {word for word in re.findall(r"[a-z][a-z0-9]{3,}", (text or "").casefold()) if word not in STOP_WORDS}


def account_to_dict(account):
    return {
        "provider": account.provider, "provider_account_id": account.provider_account_id,
        "handle": account.handle, "name": account.name, "bio": account.bio,
        "follower_count": account.follower_count, "following_count": account.following_count,
        "most_recent_post_id": account.most_recent_post_id, "profile_url": account.profile_url,
        "fetched_at": account.fetched_at, "source_payload": account.source_payload,
    }


def account_from_dict(data):
    return DiscoveredAccount(**data)


def post_to_dict(post):
    return {
        "provider": post.provider, "provider_post_id": post.provider_post_id,
        "provider_account_id": post.provider_account_id, "text": post.text,
        "published_at": post.published_at, "url": post.url, "fetched_at": post.fetched_at,
        "source_payload": post.source_payload,
    }


def post_from_dict(data):
    return RecentPost(**data)


def comment_to_dict(comment):
    return {
        "provider": comment.provider, "provider_comment_id": comment.provider_comment_id,
        "provider_post_id": comment.provider_post_id, "author": account_to_dict(comment.author),
        "text": comment.text, "published_at": comment.published_at, "url": comment.url,
        "fetched_at": comment.fetched_at, "source_payload": comment.source_payload,
    }


def comment_from_dict(data):
    values = {key: value for key, value in data.items() if key != "author"}
    return PostComment(author=account_from_dict(data["author"]), **values)


def business_evidence(text):
    """Return deliberate business signals; generic lexical overlap is never evidence."""
    haystack = " " + re.sub(r"[^a-z0-9]+", " ", (text or "").casefold()) + " "
    def matched(signal):
        if signal in PREFIX_SIGNALS:
            return bool(re.search(r"\b" + re.escape(signal) + r"\w*\b", haystack))
        return f" {signal} " in haystack
    return {
        label: [signal for signal in signals if matched(signal)]
        for label, signals in BUSINESS_SIGNALS.items()
        if any(matched(signal) for signal in signals)
    }


def evidence_count(evidence):
    return sum(len(values) for values in evidence.values())


def is_low_value_account(text, evidence):
    haystack = (text or "").casefold()
    if any(pattern in haystack for pattern in ENGAGEMENT_PATTERNS + IRRELEVANT_PATTERNS):
        return True
    return not evidence and any(pattern in haystack for pattern in MOTIVATION_PATTERNS)


def _cached_or_fetch_account(db, provider, handle, now):
    cached = db.cached_social_account_by_handle(provider.name, handle_key(handle), now - PROFILE_CACHE_AGE)
    if cached:
        return cached["id"], account_from_dict(cached["profile"])
    account = provider.get_account_by_handle(handle)
    return db.upsert_social_account(account), account


def _cached_or_fetch_posts(db, provider, social_account_id, account_id, limit, now, refresh_if_short=False):
    cached = db.cached_social_posts(social_account_id, now - POST_CACHE_AGE)
    if cached:
        cached_posts = [post_from_dict(item["post"]) for item in cached]
        page_scanned = any(
            isinstance(post.source_payload, dict) and "page_item_count" in post.source_payload
            for post in cached_posts
        )
        if not refresh_if_short or page_scanned:
            return cached_posts[:limit]
    posts = provider.get_recent_posts([account_id], limit)
    db.save_social_posts(social_account_id, posts)
    return posts


def configured_provider():
    name = social_provider_name()
    if name == "disabled":
        return None
    if name == "fixture":
        return FixtureSocialProvider()
    if name == "socialdata":
        return SocialDataProvider()
    raise SocialDiscoveryError(f"Social discovery provider '{name}' is not implemented.")


def derive_queries(session, context, seed):
    """Derive bounded search phrases locally; raw session text is never sent as a provider payload."""
    current = terms(session["raw_brain_dump"])
    business = set()
    personal = set()
    for fact in context.get("memory", []):
        target = business if fact.get("kind") == "business" else personal
        target.update(terms(fact.get("text", "")))
    niche = terms(seed.bio) | business
    weighted = {}
    for source, weight in [(niche, 3), (current, 2), (personal, 1)]:
        for word in source:
            weighted[word] = weighted.get(word, 0) + weight
    selected = [word for word, _ in sorted(weighted.items(), key=lambda pair: (-pair[1], pair[0]))[:6]]
    if not selected:
        selected = sorted(terms(seed.bio))[:3]
    queries = []
    for index in range(0, len(selected), 2):
        phrase = " ".join(selected[index:index + 2])
        if phrase:
            queries.append(phrase)
    return queries[:MAX_SEARCHES], current, niche | personal


def audience_score(candidate, seed):
    if not candidate.follower_count or not seed.follower_count:
        return 0
    ratio = max(candidate.follower_count / seed.follower_count, seed.follower_count / candidate.follower_count)
    if ratio <= 2:
        return 5
    if ratio <= 4:
        return 4
    if ratio <= 10:
        return 3
    if ratio <= 25:
        return 2
    return 1


def active_posts(posts, now):
    return [post for post in posts if (published := parse_time(post.published_at)) and now - published <= ACTIVE_POST_AGE]


def score_candidate(candidate, seed, posts, current_terms, context_terms, now):
    active = active_posts(posts, now)
    evidence_terms = terms(candidate.bio)
    for post in active:
        evidence_terms.update(terms(post.text))
    niche_overlap = sorted(evidence_terms & context_terms)
    today_overlap = sorted(evidence_terms & current_terms)
    niche = min(5, len(niche_overlap))
    today = min(5, len(today_overlap))
    audience = audience_score(candidate, seed)
    newest = max((parse_time(post.published_at) for post in active), default=None)
    age = (now - newest).days if newest else None
    activity = 5 if age is not None and age <= 3 else 4 if age is not None and age <= 7 else 3 if age is not None else 0
    relevant_posts = [post for post in active if terms(post.text) & (current_terms | context_terms)]
    start = max(relevant_posts or active, key=lambda post: len(terms(post.text) & (current_terms | context_terms)), default=None)
    conversation = 5 if start and terms(start.text) & current_terms else 3 if start else 0
    qualifies = bool(niche and audience >= 2 and activity and (today or niche) and start)
    scores = {"niche": niche, "audience": audience, "activity": activity, "today": today, "conversation": conversation}
    total = niche * 3 + audience * 2 + activity * 2 + today * 3 + conversation
    return qualifies, total, scores, niche_overlap, today_overlap, start, age


def discovery_recommendation(candidate, seed, account_id, posts, current_terms, context_terms, now):
    qualifies, total, scores, niche_overlap, today_overlap, start, age = score_candidate(
        candidate, seed, posts, current_terms, context_terms, now
    )
    if not qualifies:
        return None
    shared = ", ".join((today_overlap or niche_overlap)[:4])
    why_you = (
        f"Their public profile and recent posts overlap with ACC's current context: {shared}. "
        f"Their observed audience is {candidate.follower_count:,} followers versus {seed.follower_count:,}."
    )
    why_now = f"They posted {age} day{'s' if age != 1 else ''} ago about {', '.join(sorted(terms(start.text) & (current_terms | context_terms))[:3]) or 'this topic'}."
    return {
        "social_account_id": account_id,
        "account": account_to_dict(candidate),
        "posts": [post_to_dict(post) for post in posts],
        "assessment": {
            "why_you": why_you,
            "why_now": why_now,
            "start_here": {"text": start.text, "url": start.url, "published_at": start.published_at},
            "scores": scores,
            "evidence": {"niche_terms": niche_overlap, "today_terms": today_overlap, "profile_fetched_at": candidate.fetched_at},
        },
        "total_score": total,
    }


def _anchor_post_rejection_reason(post):
    raw = post.source_payload.get("data", {}) if isinstance(post.source_payload, dict) else {}
    if _anchor_post_is_reply(post):
        return "reply"
    if isinstance(raw, dict) and raw.get("retweeted_status"):
        return "repost"
    text = post.text.strip() if isinstance(post.text, str) else ""
    if re.fullmatch(r"https?://\S+", text):
        return "url_only"
    published = parse_time(post.published_at)
    if not published:
        return "missing_date"
    reply_count = raw.get("reply_count", 0) if isinstance(raw, dict) else 0
    if not isinstance(reply_count, int) or reply_count < MIN_ANCHOR_REPLY_COUNT:
        return "low_reply_activity"
    return None


def _anchor_post_score(post, context_evidence, now):
    if _anchor_post_rejection_reason(post):
        return None
    raw = post.source_payload.get("data", {}) if isinstance(post.source_payload, dict) else {}
    published = parse_time(post.published_at)
    age_days = max(0, (now - published).total_seconds() / 86400)
    evidence = business_evidence(post.text)
    reply_count = raw.get("reply_count", 0) if isinstance(raw, dict) else 0
    recency = 30 / (1 + age_days / 30)
    reply_activity = min(10, 1.5 * math.log2(reply_count + 1))
    topical_boost = (
        evidence_count(evidence) * 4
        + len(evidence) * 3
        + len(set(evidence) & set(context_evidence)) * 5
    )
    return recency + reply_activity + topical_boost


def _anchor_post_is_reply(post):
    raw = post.source_payload.get("data", {}) if isinstance(post.source_payload, dict) else {}
    parent = raw.get("in_reply_to_status_id_str", raw.get("in_reply_to_status_id")) if isinstance(raw, dict) else None
    return bool(str(parent or "").strip())


def _people_post_rejection_reason(post):
    """Return only objective reasons a post cannot open the requested reply flow."""
    raw = post.source_payload.get("data", {}) if isinstance(post.source_payload, dict) else {}
    if _anchor_post_is_reply(post):
        return "reply"
    if isinstance(raw, dict) and raw.get("retweeted_status"):
        return "repost"
    text = post.text.strip() if isinstance(post.text, str) else ""
    if not text or re.fullmatch(r"https?://\S+", text):
        return "unusable"
    if not parse_time(post.published_at):
        return "missing_date"
    return None


def _chronological_people_posts(posts):
    """Newest original public posts first; popularity is intentionally ignored."""
    usable = [post for post in posts if _people_post_rejection_reason(post) is None]
    return sorted(usable, key=lambda post: parse_time(post.published_at), reverse=True)


def _thoughtful_comment_score(comment):
    """Assess observable substance, never a person's bio, followers, or presumed authorship."""
    text = " ".join((comment.text or "").split())
    normalized = text.casefold()
    words = re.findall(r"[a-z0-9']+", normalized)
    if not text or any(pattern in normalized for pattern in ENGAGEMENT_COMMENT_PATTERNS):
        return None
    if normalized.strip(".! ") in GENERIC_COMMENT_PATTERNS:
        return None
    if len(words) < 7 or len(text) < 32:
        return None
    # A bounded score favours an actual point and a little reasoning. It never
    # depends on popularity or a profile bio.
    reasoning = sum(marker in normalized for marker in ("because", "but", "when", "if ", "instead", "rather", "i "))
    specificity = sum(marker in normalized for marker in ("customer", "product", "work", "people", "writing", "practice", "experience", "idea"))
    return min(len(words), 36) + min(len(text) // 18, 12) + reasoning * 5 + specificity * 2


def _comment_reason(comment):
    text = " ".join((comment.text or "").split())
    excerpt = text[:220].rstrip()
    if len(text) > len(excerpt):
        excerpt += "…"
    return f'They add a specific thought in their comment: “{excerpt}”'


def _people_diagnostic_post(post, comments, cached):
    return {
        "id": post.provider_post_id,
        "url": post.url,
        "published_at": post.published_at,
        "comments": _comment_diagnostic(None, post.provider_post_id, comments, cached),
    }


def discover_dan_people(db, session, provider, trace):
    """One evidence-backed, manual X conversation path for People V1.

    The anchor's newest usable post supplies a current conversation.  The
    commenter is selected from what they actually wrote, not from their bio,
    audience size, or a business-persona classifier.
    """
    if not hasattr(provider, "get_post_comments"):
        raise SocialDiscoveryError(f"Social discovery provider '{provider.name}' does not support post comments.")
    now = utcnow()
    diagnostic = {
        "experience": "dan_commenter_v1", "anchor_handle": DAN_KOE_HANDLE,
        "posts_considered": [], "selected_post": None, "comments_considered": 0,
        "comments_rejected": {}, "commenter_selected": None, "profile": "not_attempted",
        "recent_posts": "not_attempted", "partial_candidate_coverage": False,
    }
    trace.diagnostic = diagnostic
    try:
        trace.stage = "dan_profile"
        trace.anchor_handle = DAN_KOE_HANDLE
        dan_account_id, dan = _cached_or_fetch_account(db, provider, DAN_KOE_HANDLE, now)
        trace.stage = "dan_timeline"
        timeline = _cached_or_fetch_posts(
            db, provider, dan_account_id, dan.provider_account_id, ANCHOR_POST_SCAN_LIMIT, now,
            refresh_if_short=provider.name == "socialdata",
        )
    except SocialDiscoveryError:
        raise

    posts = _chronological_people_posts(timeline)[:PEOPLE_ANCHOR_POST_SCAN_LIMIT]
    if not posts:
        return DiscoveryOutcome("insufficient", "Dan Koe has no usable recent original post in the available timeline.", [], [], diagnostic)

    excluded = db.discovery_excluded_handles() | {handle_key(dan.handle)}
    selected = None
    for post in posts:
        trace.stage = "dan_comments"
        cached = db.cached_anchor_comments(dan_account_id, post.provider_post_id, now - POST_CACHE_AGE)
        try:
            if cached:
                comments = [comment_from_dict(item) for item in cached][:social_anchor_comment_limit()]
                cached_hit = True
            else:
                comments = provider.get_post_comments([post.provider_post_id], social_anchor_comment_limit())
                db.save_anchor_comments(dan_account_id, comments)
                cached_hit = False
        except SocialDiscoveryError:
            # A later recent post may still give the user a usable conversation.
            diagnostic["posts_considered"].append({"id": post.provider_post_id, "url": post.url, "outcome": "comments_unavailable"})
            continue
        diagnostic["posts_considered"].append(_people_diagnostic_post(post, comments, cached_hit))
        candidates = []
        for comment in comments:
            diagnostic["comments_considered"] += 1
            key = handle_key(comment.author.handle)
            if key in excluded:
                diagnostic["comments_rejected"]["already_seen"] = diagnostic["comments_rejected"].get("already_seen", 0) + 1
                continue
            score = _thoughtful_comment_score(comment)
            if score is None:
                diagnostic["comments_rejected"]["generic_or_insubstantial"] = diagnostic["comments_rejected"].get("generic_or_insubstantial", 0) + 1
                continue
            candidates.append((score, comment))
        if candidates:
            # The source order only breaks an equal observable-substance score.
            candidates.sort(key=lambda item: item[0], reverse=True)
            selected = (post, candidates[0][1])
            break

    if selected is None:
        return DiscoveryOutcome("insufficient", "No recent Dan Koe comment added enough substance to recommend someone honestly.", [], [], diagnostic)

    anchor_post, comment = selected
    source_account = comment.author
    diagnostic["selected_post"] = {"id": anchor_post.provider_post_id, "url": anchor_post.url, "published_at": anchor_post.published_at}
    diagnostic["commenter_selected"] = source_account.handle
    trace.anchor_handle = None
    trace.stage = "commenter_profile"
    profile = source_account
    cached_profile = db.cached_social_accounts(provider.name, [source_account.provider_account_id], now - PROFILE_CACHE_AGE)
    if source_account.provider_account_id in cached_profile:
        profile = account_from_dict(cached_profile[source_account.provider_account_id]["profile"])
        diagnostic["profile"] = "cached"
    else:
        try:
            returned = provider.get_accounts([source_account.provider_account_id])
            profile = next((item for item in returned if item.provider_account_id == source_account.provider_account_id), source_account)
            diagnostic["profile"] = "provider" if profile is not source_account else "comment_metadata"
        except SocialDiscoveryError:
            diagnostic["profile"] = "comment_metadata"
            diagnostic["partial_candidate_coverage"] = True
    account_id = db.upsert_social_account(profile)

    trace.stage = "commenter_recent_posts"
    recent_posts = []
    recent_posts_status = "available"
    try:
        fetched = _cached_or_fetch_posts(
            db, provider, account_id, profile.provider_account_id, PEOPLE_CANDIDATE_POST_SCAN_LIMIT, now,
        )
        recent_posts = _chronological_people_posts(fetched)[:POST_LIMIT]
        if not recent_posts:
            recent_posts_status = "unavailable"
    except SocialDiscoveryError:
        recent_posts_status = "unavailable"
        diagnostic["partial_candidate_coverage"] = True
    diagnostic["recent_posts"] = recent_posts_status
    workflow = {
        "version": 1,
        "anchor": {"account": account_to_dict(dan), "post": post_to_dict(anchor_post)},
        "comment": comment_to_dict(comment),
        "recent_posts_status": recent_posts_status,
    }
    recommendation = {
        "social_account_id": account_id,
        "account": account_to_dict(profile),
        "posts": [post_to_dict(post) for post in recent_posts],
        "assessment": {
            "people_workflow": workflow,
            "why_this_person": _comment_reason(comment),
            "evidence": {"comment": comment_to_dict(comment)},
        },
        "total_score": 1,
    }
    diagnostic["recommendations"] = 1
    if provider.name == "fixture":
        notice = "Offline fixture preview — no live X data was requested."
        status = "fixture"
    elif diagnostic["partial_candidate_coverage"]:
        notice = "One commenter was selected from Dan Koe's post. Some profile or recent-post evidence was unavailable."
        status = "ready"
    else:
        notice = "One new person was selected from Dan Koe's current conversation."
        status = "ready"
    return DiscoveryOutcome(status, notice, [recommendation], [], diagnostic)


def _comment_diagnostic(provider, post_id, comments, cached):
    if cached:
        return {
            "outcome": "cached", "http_status": None, "provider_comments_returned": None,
            "accepted_direct_comments": len(comments), "rejected": {},
        }
    provider_diagnostics = getattr(provider, "last_comment_diagnostics", {})
    diagnostic = provider_diagnostics.get(post_id, {}) if isinstance(provider_diagnostics, dict) else {}
    return {
        "outcome": diagnostic.get("outcome", "ok"),
        "http_status": diagnostic.get("http_status", 200),
        "provider_comments_returned": diagnostic.get("provider_comments_returned", len(comments)),
        "accepted_direct_comments": diagnostic.get("accepted_direct_comments", len(comments)),
        "rejected": diagnostic.get("rejected", {}),
    }


def _anchor_failure_diagnostic(kind, trace, cause):
    return {
        "kind": kind,
        "stage": trace.stage,
        "exception_type": type(cause).__name__[:80],
        "message": "Anchor discovery stopped before it could finish.",
    }


def _candidate_failure_diagnostic(candidate, stage, cause):
    """Record bounded, public-identifier-only candidate failures."""
    return {
        "handle": candidate.handle,
        "stage": stage,
        "kind": "provider_error" if isinstance(cause, SocialDiscoveryError) else "runtime_error",
        "exception_type": type(cause).__name__[:80],
        "message": "Candidate evidence could not be retrieved.",
    }


def _candidate_prequalifies(account):
    evidence = business_evidence(account.bio)
    return bool(evidence) and not is_low_value_account(account.bio, evidence)


def _anchor_recommendation(candidate, account_id, posts, trail, context_evidence, now):
    active = active_posts(posts, now)
    profile_evidence = business_evidence(candidate.bio)
    combined = {label: list(values) for label, values in profile_evidence.items()}
    business_posts = []
    for post in active:
        post_evidence = business_evidence(post.text)
        if post_evidence:
            business_posts.append((post, post_evidence))
            for label, values in post_evidence.items():
                combined.setdefault(label, [])
                combined[label].extend(value for value in values if value not in combined[label])
    joined = " ".join([candidate.bio, *[post.text for post in active]])
    if is_low_value_account(joined, combined) or not business_posts:
        return None
    # One incidental business word is not enough: require two categories or three specific signals.
    if len(combined) < 2 and evidence_count(combined) < 3:
        return None
    context_labels = sorted(set(combined) & set(context_evidence))
    start, start_evidence = max(
        business_posts,
        key=lambda item: (len(set(item[1]) & set(context_evidence)), evidence_count(item[1]), parse_time(item[0].published_at) or datetime.min.replace(tzinfo=timezone.utc)),
    )
    published = parse_time(start.published_at)
    age = (now - published).days if published else None
    activity = 5 if age is not None and age <= 3 else 4 if age is not None and age <= 7 else 3
    audience = 2 if candidate.follower_count and candidate.follower_count >= 500 else 1 if candidate.follower_count else 0
    total = len(combined) * 12 + evidence_count(combined) * 3 + len(context_labels) * 8 + activity * 2 + audience
    labels = sorted(combined)
    matching = ", ".join(context_labels or labels[:3])
    anchor_account, anchor_post, comment = trail
    return {
        "social_account_id": account_id,
        "account": account_to_dict(candidate),
        "posts": [post_to_dict(post) for post in posts],
        "assessment": {
            "why_you": f"Their public bio and recent posts contain business evidence about {matching}.",
            "why_now": f"They posted {age} day{'s' if age != 1 else ''} ago; that business-focused post is the suggested starting point.",
            "found_through": {
                "label": f"Active in {anchor_account.name or anchor_account.handle}'s audience",
                "anchor_handle": anchor_account.handle,
                "anchor_post": {"text": anchor_post.text, "url": anchor_post.url, "published_at": anchor_post.published_at},
                "comment": {"text": comment.text, "url": comment.url, "published_at": comment.published_at},
            },
            "start_here": {"text": start.text, "url": start.url, "published_at": start.published_at},
            "scores": {"business_fit": len(combined), "business_evidence": evidence_count(combined), "context_relevance": len(context_labels), "activity": activity, "audience": audience},
            "evidence": {"business_labels": labels, "context_labels": context_labels, "anchor_comment": comment_to_dict(comment)},
        },
        "total_score": total,
    }


def discover_from_anchors(db, session, context, provider, anchors, trace):
    if not hasattr(provider, "get_post_comments"):
        raise SocialDiscoveryError(f"Social discovery provider '{provider.name}' does not support anchor comments.")
    now = utcnow()
    context_text = " ".join([session["raw_brain_dump"], *[item.get("text", "") for item in context.get("memory", []) if item.get("kind") == "business"]])
    context_evidence = business_evidence(context_text)
    trails = []
    selected_anchor_posts = 0
    diagnostic = {
        "anchors": [], "unique_commenters": 0, "unique_candidates": 0,
        "candidate_prequalified": 0, "candidate_shortlist": 0,
        "profiles_enriched": 0, "candidate_timelines_inspected": 0,
        "business_qualified_candidates": 0, "recommendations": 0,
        "successful_anchors": 0, "failed_anchors": 0, "partial_anchor_coverage": False,
        "partial_candidate_coverage": False,
        "candidate_profile_enrichment": {"cached": 0, "batch": {"outcome": "not_needed"}, "succeeded": [], "failed": []},
        "candidate_timeline_enrichment": {"succeeded": [], "failed": []},
        "candidate_skips": [],
    }
    trace.diagnostic = diagnostic
    for handle in anchors[:social_anchor_limit()]:
        anchor_diagnostic = {
            "handle": handle,
            "processed": False,
            "outcome": "failed",
            "reply_posts_excluded": 0,
            "reposts_excluded": 0,
            "url_only_posts_excluded": 0,
            "low_reply_activity_posts_excluded": 0,
            "missing_date_posts_excluded": 0,
            "eligible_anchor_posts": 0,
            "selected_posts": [],
            "unique_commenters_produced": 0,
        }
        diagnostic["anchors"].append(anchor_diagnostic)
        try:
            trace.stage = "anchor_profile"
            trace.anchor_handle = handle
            anchor_account_id, anchor_account = _cached_or_fetch_account(db, provider, handle, now)
            anchor_diagnostic["handle"] = anchor_account.handle
            anchor_diagnostic["processed"] = True
            post_limit = social_anchor_post_limit()
            scan_limit = max(ANCHOR_POST_SCAN_LIMIT, post_limit)
            trace.stage = "anchor_timeline"
            posts = _cached_or_fetch_posts(
                db, provider, anchor_account_id, anchor_account.provider_account_id, scan_limit, now,
                refresh_if_short=provider.name == "socialdata",
            )
            eligible_posts = []
            trace.stage = "anchor_post_selection"
            for post in posts:
                reason = _anchor_post_rejection_reason(post)
                if reason:
                    anchor_diagnostic[ANCHOR_REJECTION_DIAGNOSTIC_KEYS[reason]] += 1
                    continue
                score = _anchor_post_score(post, context_evidence, now)
                if score is not None:
                    eligible_posts.append((post, score))
            anchor_diagnostic["eligible_anchor_posts"] = len(eligible_posts)
            selected_posts = sorted(eligible_posts, key=lambda item: item[1], reverse=True)[:post_limit]
            anchor_commenters = set()
            for anchor_post, score in selected_posts:
                selected_anchor_posts += 1
                trace.stage = "anchor_comments"
                cached_comments = db.cached_anchor_comments(anchor_account_id, anchor_post.provider_post_id, now - POST_CACHE_AGE)
                if cached_comments:
                    comments = [comment_from_dict(item) for item in cached_comments][:social_anchor_comment_limit()]
                    comment_diagnostic = _comment_diagnostic(provider, anchor_post.provider_post_id, comments, cached=True)
                else:
                    comments = provider.get_post_comments([anchor_post.provider_post_id], social_anchor_comment_limit())
                    db.save_anchor_comments(anchor_account_id, comments)
                    comment_diagnostic = _comment_diagnostic(provider, anchor_post.provider_post_id, comments, cached=False)
                anchor_diagnostic["selected_posts"].append({
                    "id": anchor_post.provider_post_id,
                    "url": anchor_post.url,
                    "score": score,
                    "comments": comment_diagnostic,
                })
                for comment in comments:
                    if comment.author.provider_account_id != anchor_account.provider_account_id:
                        trails.append((comment.author, anchor_account, anchor_post, comment))
                        anchor_commenters.add((comment.author.provider, comment.author.provider_account_id))
            anchor_diagnostic["unique_commenters_produced"] = len(anchor_commenters)
            anchor_diagnostic["outcome"] = "success"
            diagnostic["successful_anchors"] += 1
        except SocialDiscoveryError as exc:
            anchor_diagnostic["failure"] = _anchor_failure_diagnostic("provider_error", trace, exc)
            diagnostic["failed_anchors"] += 1
        except Exception as exc:
            anchor_diagnostic["failure"] = _anchor_failure_diagnostic("runtime_error", trace, exc)
            diagnostic["failed_anchors"] += 1
    diagnostic["partial_anchor_coverage"] = bool(diagnostic["failed_anchors"] and diagnostic["successful_anchors"])

    def with_partial_coverage(notice):
        if diagnostic["partial_anchor_coverage"] and diagnostic["partial_candidate_coverage"]:
            return notice + " Discovery used partial trusted-anchor and candidate coverage."
        if diagnostic["partial_anchor_coverage"]:
            return notice + " Discovery used partial trusted-anchor coverage."
        if diagnostic["partial_candidate_coverage"]:
            return notice + " Discovery used partial candidate coverage."
        return notice

    trace.anchor_handle = None
    trace.stage = "candidate_prequalification"
    diagnostic["unique_commenters"] = len({(candidate.provider, candidate.provider_account_id) for candidate, *_ in trails})
    if not diagnostic["successful_anchors"] and diagnostic["failed_anchors"]:
        return DiscoveryOutcome(
            "unavailable",
            "People discovery could not retrieve usable data from the configured anchors.",
            [], [], diagnostic,
        )
    if not selected_anchor_posts:
        return DiscoveryOutcome(
            "insufficient",
            with_partial_coverage("No usable top-level anchor posts had meaningful reply activity; ACC did not request commenters."),
            [], [], diagnostic,
        )
    if not trails:
        return DiscoveryOutcome(
            "insufficient",
            with_partial_coverage("The selected anchor posts returned no usable direct commenters; ACC did not invent recommendations."),
            [], [], diagnostic,
        )
    excluded = db.discovery_excluded_handles()
    unique = {}
    for candidate, anchor_account, anchor_post, comment in trails:
        key = handle_key(candidate.handle)
        if key not in excluded and _candidate_prequalifies(candidate):
            unique.setdefault((candidate.provider, candidate.provider_account_id), (candidate, anchor_account, anchor_post, comment))
    shortlist = list(unique.values())[:social_candidate_limit()]
    diagnostic["unique_candidates"] = len(unique)
    diagnostic["candidate_prequalified"] = len(unique)
    diagnostic["candidate_shortlist"] = len(shortlist)
    if not shortlist:
        return DiscoveryOutcome(
            "insufficient", with_partial_coverage("No new anchor commenters met the business-evidence requirements; ACC did not invent recommendations."),
            [], [], diagnostic,
        )
    trace.stage = "candidate_profile_enrichment"
    cached = db.cached_social_accounts(provider.name, [candidate.provider_account_id for candidate, *_ in shortlist], now - PROFILE_CACHE_AGE)
    missing = [candidate.provider_account_id for candidate, *_ in shortlist if candidate.provider_account_id not in cached]
    fresh = {key: account_from_dict(value["profile"]) for key, value in cached.items()}
    profile_diagnostic = diagnostic["candidate_profile_enrichment"]
    profile_diagnostic["cached"] = len(fresh)
    profile_diagnostic["succeeded"].extend(
        {"handle": account.handle, "outcome": "cached"} for account in fresh.values()
    )
    if missing:
        profile_diagnostic["batch"] = {"outcome": "attempted", "requested": len(missing)}
        try:
            returned = provider.get_accounts(missing)
            returned_by_id = {item.provider_account_id: item for item in returned}
            profile_diagnostic["batch"] = {"outcome": "success", "requested": len(missing), "returned": len(returned_by_id)}
            fresh.update(returned_by_id)
            for source_account, *_ in shortlist:
                if source_account.provider_account_id in missing:
                    account = returned_by_id.get(source_account.provider_account_id)
                    if account is None:
                        profile_diagnostic["failed"].append({
                            "handle": source_account.handle, "stage": "candidate_profile_enrichment",
                            "kind": "provider_data_missing", "exception_type": None,
                            "message": "Candidate profile was not returned by the provider.",
                        })
                    else:
                        profile_diagnostic["succeeded"].append({"handle": account.handle, "outcome": "batch"})
        except Exception as exc:
            profile_diagnostic["batch"] = {
                "outcome": "failed", "requested": len(missing),
                "kind": "provider_error" if isinstance(exc, SocialDiscoveryError) else "runtime_error",
                "exception_type": type(exc).__name__[:80],
                "message": "Candidate profile batch could not be retrieved.",
            }
            # A batch can fail because of one provider-side item or endpoint issue. Retry each
            # account independently so available candidate evidence is never discarded wholesale.
            for source_account, *_ in shortlist:
                if source_account.provider_account_id not in missing:
                    continue
                try:
                    returned = provider.get_accounts([source_account.provider_account_id])
                    returned_by_id = {item.provider_account_id: item for item in returned}
                    account = returned_by_id.get(source_account.provider_account_id)
                    if account is None:
                        profile_diagnostic["failed"].append({
                            "handle": source_account.handle, "stage": "candidate_profile_enrichment",
                            "kind": "provider_data_missing", "exception_type": None,
                            "message": "Candidate profile was not returned by the provider.",
                        })
                        continue
                    fresh[account.provider_account_id] = account
                    profile_diagnostic["succeeded"].append({"handle": account.handle, "outcome": "individual_fallback"})
                except Exception as item_exc:
                    profile_diagnostic["failed"].append(
                        _candidate_failure_diagnostic(source_account, "candidate_profile_enrichment", item_exc)
                    )
    diagnostic["profiles_enriched"] = len(fresh)
    candidates = []
    for source_account, anchor_account, anchor_post, comment in shortlist:
        account = fresh.get(source_account.provider_account_id)
        if account is None:
            diagnostic["candidate_skips"].append({"handle": source_account.handle, "stage": "candidate_profile_enrichment", "reason": "profile_unavailable"})
            continue
        if _candidate_prequalifies(account):
            try:
                candidates.append((db.upsert_social_account(account), account, anchor_account, anchor_post, comment))
            except Exception as exc:
                profile_diagnostic["failed"].append(
                    _candidate_failure_diagnostic(account, "candidate_profile_persistence", exc)
                )
                diagnostic["candidate_skips"].append({"handle": account.handle, "stage": "candidate_profile_persistence", "reason": "profile_unavailable"})
        else:
            diagnostic["candidate_skips"].append({"handle": account.handle, "stage": "candidate_profile_enrichment", "reason": "profile_no_longer_qualified"})
    diagnostic["partial_candidate_coverage"] = bool(profile_diagnostic["failed"])
    trace.stage = "candidate_timeline_enrichment"
    posts_by_account = {}
    timeline_diagnostic = diagnostic["candidate_timeline_enrichment"]
    for account_id, account, *_ in candidates:
        try:
            posts = _cached_or_fetch_posts(db, provider, account_id, account.provider_account_id, POST_LIMIT, now)
            posts_by_account[account_id] = posts
            timeline_diagnostic["succeeded"].append({"handle": account.handle, "posts": len(posts)})
        except Exception as exc:
            timeline_diagnostic["failed"].append(
                _candidate_failure_diagnostic(account, "candidate_timeline_enrichment", exc)
            )
            diagnostic["candidate_skips"].append({"handle": account.handle, "stage": "candidate_timeline_enrichment", "reason": "timeline_unavailable"})
    if timeline_diagnostic["failed"]:
        diagnostic["partial_candidate_coverage"] = True
    diagnostic["candidate_timelines_inspected"] = len(posts_by_account)
    trace.stage = "candidate_ranking"
    ranked = []
    for account_id, account, anchor_account, anchor_post, comment in candidates:
        recommendation = _anchor_recommendation(account, account_id, posts_by_account.get(account_id, []), (anchor_account, anchor_post, comment), context_evidence, now)
        if recommendation:
            ranked.append(recommendation)
    diagnostic["business_qualified_candidates"] = len(ranked)
    ranked.sort(key=lambda item: item["total_score"], reverse=True)
    selected = ranked[:5]
    diagnostic["recommendations"] = len(selected)
    if len(selected) >= 5:
        return DiscoveryOutcome("ready", with_partial_coverage("Five new people were discovered from trusted-anchor audiences."), selected, [], diagnostic)
    if not candidates:
        notice = "No candidate profiles could be verified from the available anchor commenters; ACC did not invent recommendations."
    elif not posts_by_account:
        notice = "No candidate timelines could be verified from the available profiles; ACC did not invent recommendations."
    else:
        notice = f"Only {len(selected)} new anchor commenters met the business-evidence requirements; ACC did not invent the rest."
    notice = with_partial_coverage(notice)
    return DiscoveryOutcome(
        "insufficient", notice,
        selected, [], diagnostic,
    )


def _discover_new_people(db, session, context, provider, trace):
    trace.stage = "provider_configuration"
    provider = provider or configured_provider()
    if provider is None:
        return DiscoveryOutcome("unconfigured", "Discovery is not configured. Enable the local fixture to test People.", [], [])
    # People V1 deliberately begins with one trusted neighborhood and one
    # conversation, rather than the earlier five-person business scorer.
    # Custom test providers retain the legacy path below so historic data and
    # its regression coverage remain readable while the real providers use the
    # new product flow.
    if provider.name in {"socialdata", "fixture"}:
        return discover_dan_people(db, session, provider, trace)
    anchors = social_anchor_handles()
    if anchors:
        trace.stage = "anchor_configuration"
        return discover_from_anchors(db, session, context, provider, anchors, trace)
    if provider.name == "socialdata":
        raise SocialDiscoveryError("SocialData discovery needs ACC_SOCIAL_ANCHORS; no broad public-search fallback is used.")
    trace.stage = "seed_profile"
    now = utcnow()
    seed = db.cached_social_account_by_handle(provider.name, handle_key(social_seed_handle()), now - PROFILE_CACHE_AGE)
    if seed is None:
        seed = provider.get_account_by_handle(social_seed_handle())
        db.upsert_social_account(seed)
    else:
        seed = account_from_dict(seed["profile"])
    queries, current_terms, context_terms = derive_queries(session, context, seed)
    trace.stage = "account_search"
    searched = provider.search_accounts(queries, SEARCH_LIMIT)
    excluded = db.discovery_excluded_handles()
    unique = {}
    for candidate in searched:
        key = handle_key(candidate.handle)
        if candidate.provider_account_id != seed.provider_account_id and key not in excluded:
            unique.setdefault((candidate.provider, candidate.provider_account_id), candidate)
    pool = list(unique.values())[:ENRICH_LIMIT]
    trace.stage = "candidate_profile_enrichment"
    cached = db.cached_social_accounts(provider.name, [item.provider_account_id for item in pool], now - PROFILE_CACHE_AGE)
    missing = [item.provider_account_id for item in pool if item.provider_account_id not in cached]
    fresh = {key: account_from_dict(value["profile"]) for key, value in cached.items()}
    if missing:
        fresh.update({item.provider_account_id: item for item in provider.get_accounts(missing)})
    accounts = []
    for candidate in pool:
        account = fresh.get(candidate.provider_account_id, candidate)
        account_id = db.upsert_social_account(account)
        accounts.append((account_id, account))
    prelim = sorted(accounts, key=lambda pair: (audience_score(pair[1], seed), len(terms(pair[1].bio) & context_terms)), reverse=True)
    trace.stage = "candidate_timeline_enrichment"
    posts_by_account = {}
    missing_posts = []
    for account_id, account in prelim:
        cached_posts = db.cached_social_posts(account_id, now - POST_CACHE_AGE)
        if cached_posts:
            posts_by_account[account_id] = [post_from_dict(item["post"]) for item in cached_posts]
        else:
            missing_posts.append((account_id, account.provider_account_id))
    if missing_posts:
        fetched = provider.get_recent_posts([external_id for _, external_id in missing_posts], POST_LIMIT)
        grouped = {}
        for post in fetched:
            grouped.setdefault(post.provider_account_id, []).append(post)
        for account_id, external_id in missing_posts:
            account_posts = grouped.get(external_id, [])
            db.save_social_posts(account_id, account_posts)
            posts_by_account[account_id] = account_posts
    trace.stage = "candidate_ranking"
    ranked = []
    for account_id, account in prelim:
        candidate = discovery_recommendation(account, seed, account_id, posts_by_account.get(account_id, []), current_terms, context_terms, now)
        if candidate:
            ranked.append(candidate)
    ranked.sort(key=lambda item: item["total_score"], reverse=True)
    selected = ranked[:5]
    if len(selected) >= 5:
        status = "fixture" if provider.name == "fixture" else "ready"
        notice = "Development fixture: five new people were discovered from local fixture data." if provider.name == "fixture" else "Five new people were discovered from provider data."
    else:
        status = "insufficient"
        notice = f"Only {len(selected)} new accounts met the evidence requirements; ACC did not invent the rest."
    return DiscoveryOutcome(status, notice, selected, queries)


def discover_new_people(db, session, context, provider=None):
    """Run the configured People workflow; failures stay isolated to People."""
    trace = DiscoveryTrace()
    try:
        return _discover_new_people(db, session, context, provider, trace)
    except DiscoveryRuntimeError:
        raise
    except SocialDiscoveryError as exc:
        kind = "configuration_error" if trace.stage in {"provider_configuration", "anchor_configuration"} else "provider_error"
        raise DiscoveryRuntimeError(kind, trace, exc) from exc
    except Exception as exc:
        raise DiscoveryRuntimeError("runtime_error", trace, exc) from exc
