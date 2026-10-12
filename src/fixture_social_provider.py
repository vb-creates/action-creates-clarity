"""Explicitly local fixture provider for Phase A1 product testing. It never opens a network connection."""

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from src.config import ROOT
from src.social_provider import DiscoveredAccount, PostComment, RecentPost, SocialDiscoveryError


class FixtureSocialProvider:
    name = "fixture"

    def __init__(self, fixture_path=None, fail=False):
        path = Path(fixture_path or ROOT / "tests" / "fixtures" / "social-discovery.json")
        self.data = json.loads(path.read_text(encoding="utf-8"))
        self.fail = fail
        self.calls = {"seed": 0, "search": 0, "accounts": 0, "posts": 0, "comments": 0}

    def _check(self):
        if self.fail:
            raise SocialDiscoveryError("The local development fixture is configured to fail.")

    @staticmethod
    def _handle_key(handle):
        return handle.lstrip("@").casefold()

    @staticmethod
    def _now():
        return datetime.now(timezone.utc).isoformat()

    def _account(self, item):
        return DiscoveredAccount(
            provider=self.name,
            provider_account_id=item["id"],
            handle="@" + item["handle"].lstrip("@"),
            name=item["name"],
            bio=item["bio"],
            follower_count=item.get("follower_count"),
            following_count=item.get("following_count"),
            most_recent_post_id=item.get("most_recent_post_id"),
            profile_url=f"https://x.com/{item['handle'].lstrip('@')}",
            fetched_at=self._now(),
            source_payload={"fixture": True, "id": item["id"], "handle": item["handle"]},
        )

    def _all_accounts(self):
        workflow = self.data.get("people_workflow", {})
        return [
            self.data["seed_account"], *self.data["accounts"],
            *([workflow["dan"]] if workflow.get("dan") else []),
            *workflow.get("accounts", []),
        ]

    def get_account_by_handle(self, handle):
        self._check()
        self.calls["seed"] += 1
        key = self._handle_key(handle)
        for item in self._all_accounts():
            if self._handle_key(item["handle"]) == key:
                return self._account(item)
        raise SocialDiscoveryError("The configured fixture seed handle was not found.")

    def search_accounts(self, queries, limit_per_query):
        self._check()
        self.calls["search"] += 1
        results = []
        for query in queries:
            terms = {part.casefold() for part in query.split() if len(part) >= 4}
            matches = []
            for item in self.data["accounts"]:
                haystack = " ".join([item["bio"], *[post["text"] for post in item.get("posts", [])]]).casefold()
                if terms & set(haystack.replace("/", " ").replace("-", " ").split()):
                    matches.append(self._account(item))
            results.extend(matches[:limit_per_query])
        # Fixture search deliberately repeats the first result to prove local deduplication.
        return results + results[:1]

    def get_accounts(self, account_ids):
        self._check()
        self.calls["accounts"] += 1
        wanted = set(account_ids)
        return [self._account(item) for item in self._all_accounts() if item["id"] in wanted]

    def get_recent_posts(self, account_ids, limit_per_account):
        self._check()
        self.calls["posts"] += 1
        wanted = set(account_ids)
        fetched_at = self._now()
        posts = []
        for item in self._all_accounts():
            if item["id"] not in wanted:
                continue
            for raw in item.get("posts", [])[:limit_per_account]:
                published = datetime.combine(date.today() - timedelta(days=raw["days_ago"]), datetime.min.time(), tzinfo=timezone.utc)
                posts.append(RecentPost(
                    provider=self.name,
                    provider_post_id=raw["id"],
                    provider_account_id=item["id"],
                    text=raw["text"],
                    published_at=published.isoformat(),
                    url=f"https://x.com/{item['handle'].lstrip('@')}/status/{raw['id']}",
                    fetched_at=fetched_at,
                    source_payload={
                        "fixture": True, "id": raw["id"], "days_ago": raw["days_ago"],
                        "data": {key: raw[key] for key in ("reply_count", "retweeted_status", "in_reply_to_status_id_str") if key in raw},
                    },
                ))
        return posts

    def get_post_comments(self, post_ids, limit_per_post):
        self._check()
        self.calls["comments"] += 1
        workflow = self.data.get("people_workflow", {})
        accounts = {item["id"]: item for item in workflow.get("accounts", [])}
        comments_by_post = workflow.get("comments", {})
        fetched_at = self._now()
        result = []
        for post_id in post_ids:
            for raw in comments_by_post.get(post_id, [])[:limit_per_post]:
                author = accounts.get(raw.get("author_id"))
                if not author:
                    continue
                published = datetime.combine(date.today() - timedelta(days=raw.get("days_ago", 0)), datetime.min.time(), tzinfo=timezone.utc)
                result.append(PostComment(
                    provider=self.name, provider_comment_id=raw["id"], provider_post_id=post_id,
                    author=self._account(author), text=raw["text"], published_at=published.isoformat(),
                    url=f"https://x.com/{author['handle'].lstrip('@')}/status/{raw['id']}", fetched_at=fetched_at,
                    source_payload={"fixture": True, "parent": post_id, "id": raw["id"]},
                ))
        return result
