"""Offline contract tests for the SocialData People-discovery adapter."""

import json
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse

from src.social_discovery import configured_provider
from src.social_provider import SocialDiscoveryError
from src.socialdata_provider import SocialDataProvider


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return False

    def read(self):
        if isinstance(self.payload, bytes):
            return self.payload
        return json.dumps(self.payload).encode("utf-8")


class FakeOpener:
    def __init__(self, handler):
        self.handler = handler
        self.calls = []

    def __call__(self, request, timeout):
        self.calls.append((request, timeout))
        return FakeResponse(self.handler(request))


def profile(account_id="100", handle="Maker", **extra):
    return {
        "id_str": account_id,
        "screen_name": handle,
        "name": "Maker Name",
        "description": "Building useful products.",
        "followers_count": "1234",
        "friends_count": 321,
        **extra,
    }


def tweet(post_id, account_id="100", handle="Maker", **extra):
    return {
        "id_str": post_id,
        "full_text": "A source-backed post.",
        "tweet_created_at": "2026-09-22T10:00:00.000000Z",
        "user": {"id_str": account_id, "screen_name": handle},
        **extra,
    }


class SocialDataProviderTests(unittest.TestCase):
    def provider(self, handler):
        self.opener = FakeOpener(handler)
        return SocialDataProvider(api_key="test-key", opener=self.opener)

    def test_profile_lookup_normalizes_only_provider_fields(self):
        source = profile(most_recent_post_id_str="900")
        provider = self.provider(lambda request: source)

        account = provider.get_account_by_handle("@Maker")

        self.assertEqual(account.provider, "socialdata")
        self.assertEqual(account.provider_account_id, "100")
        self.assertEqual(account.handle, "@Maker")
        self.assertEqual(account.follower_count, 1234)
        self.assertEqual(account.following_count, 321)
        self.assertEqual(account.most_recent_post_id, "900")
        self.assertEqual(account.profile_url, "https://x.com/Maker")
        self.assertEqual(account.source_payload, {"endpoint": "user_profile", "data": source})
        request, timeout = self.opener.calls[0]
        self.assertEqual(request.full_url, "https://api.socialdata.tools/twitter/user/Maker")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
        self.assertEqual(timeout, 20)

    def test_search_derives_accounts_only_from_returned_tweet_authors(self):
        calls = []

        def handler(request):
            calls.append(request)
            return {"tweets": [tweet("1", "200", "Builder"), {"id_str": "ignored"}, tweet("2", "200", "Builder")]}

        provider = self.provider(handler)
        accounts = provider.search_accounts(["customer feedback", "onboarding"], 1)

        self.assertEqual([account.provider_account_id for account in accounts], ["200", "200"])
        self.assertTrue(all(account.source_payload["endpoint"] == "search_author" for account in accounts))
        self.assertEqual(len(calls), 2)
        first_query = parse_qs(urlparse(calls[0].full_url).query)
        self.assertEqual(first_query, {"query": ["customer feedback"], "type": ["Latest"]})

    def test_batch_enrichment_preserves_partial_results(self):
        def handler(request):
            self.assertEqual(request.get_method(), "POST")
            self.assertEqual(json.loads(request.data.decode("utf-8")), {"ids": ["200", "201"]})
            return {"users": [profile("200", "Builder"), {"id_str": "201"}]}

        accounts = self.provider(handler).get_accounts(["200", "201", "200"])

        self.assertEqual(len(accounts), 1)
        self.assertEqual(accounts[0].provider_account_id, "200")
        self.assertEqual(accounts[0].source_payload["endpoint"], "user_profiles_by_id")

    def test_batch_access_failure_uses_documented_individual_profile_lookup(self):
        def handler(request):
            path = urlparse(request.full_url).path
            if path.endswith("/users-by-ids"):
                raise HTTPError(request.full_url, 403, "", {}, None)
            if path.endswith("/user/200"):
                return profile("200", "Builder")
            if path.endswith("/user/201"):
                raise HTTPError(request.full_url, 404, "", {}, None)
            self.fail(f"Unexpected request: {request.full_url}")

        accounts = self.provider(handler).get_accounts(["200", "201"])

        self.assertEqual([account.provider_account_id for account in accounts], ["200"])

    def test_recent_posts_keep_exact_text_and_reject_wrong_or_incomplete_authors(self):
        source = tweet("1", full_text="Exact full text.")

        def handler(request):
            return {"tweets": [source, tweet("wrong", "201", "Other"), {"id_str": "missing-user"}, tweet("2", text="Short text.", full_text=None)]}

        posts = self.provider(handler).get_recent_posts(["100"], 2)

        self.assertEqual([post.provider_post_id for post in posts], ["1", "2"])
        self.assertEqual(posts[0].text, "Exact full text.")
        self.assertEqual(posts[1].text, "Short text.")
        self.assertEqual(posts[0].url, "https://x.com/Maker/status/1")
        self.assertEqual(posts[0].source_payload, {"endpoint": "user_timeline", "data": source, "page_item_count": 4})

    def test_post_comments_keep_direct_reply_provenance_and_author_profile(self):
        source = tweet("reply-1", "200", "Builder", in_reply_to_status_id_str="anchor-1", full_text="A real reply about my SaaS offer.")
        missing_author = tweet("missing-author", "202", "Missing", in_reply_to_status_id_str="anchor-1")
        missing_author["user"] = None

        def handler(request):
            self.assertTrue(urlparse(request.full_url).path.endswith("/tweets/anchor-1/comments"))
            return {"tweets": [source, tweet("nested", "201", "Nested", in_reply_to_status_id_str="another-reply"), missing_author]}

        provider = self.provider(handler)
        comments = provider.get_post_comments(["anchor-1"], 2)

        self.assertEqual(len(comments), 1)
        self.assertEqual(comments[0].provider_post_id, "anchor-1")
        self.assertEqual(comments[0].author.handle, "@Builder")
        self.assertEqual(comments[0].text, "A real reply about my SaaS offer.")
        self.assertEqual(comments[0].source_payload, {"endpoint": "tweet_comments", "data": source})
        self.assertEqual(provider.last_comment_diagnostics["anchor-1"], {
            "outcome": "ok", "http_status": 200, "provider_comments_returned": 3,
            "accepted_direct_comments": 1, "rejected": {"wrong_parent_id": 1, "missing_author": 1},
        })

    def test_post_comment_not_found_is_retained_as_local_diagnostics(self):
        def handler(request):
            raise HTTPError(request.full_url, 404, "", {}, None)

        provider = self.provider(handler)
        self.assertEqual(provider.get_post_comments(["anchor-1"], 20), [])
        self.assertEqual(provider.last_comment_diagnostics["anchor-1"], {
            "outcome": "not_found", "http_status": 404, "provider_comments_returned": 0,
            "accepted_direct_comments": 0, "rejected": {},
        })

    def test_provider_errors_are_safe_and_do_not_include_credentials(self):
        def handler(request):
            raise HTTPError(request.full_url, 429, "", {}, None)

        with self.assertRaisesRegex(SocialDiscoveryError, "HTTP 429") as caught:
            self.provider(handler).get_account_by_handle("@Maker")

        self.assertNotIn("test-key", str(caught.exception))

    def test_invalid_json_and_missing_key_are_rejected(self):
        with self.assertRaisesRegex(SocialDiscoveryError, "not configured"):
            SocialDataProvider(api_key="")
        with self.assertRaisesRegex(SocialDiscoveryError, "invalid JSON"):
            self.provider(lambda request: b"not-json").get_account_by_handle("@Maker")

    def test_socialdata_selection_requires_only_the_environment_key(self):
        with patch.dict(os.environ, {"ACC_SOCIAL_PROVIDER": "socialdata", "SOCIALDATA_API_KEY": "test-key"}, clear=False):
            provider = configured_provider()
        self.assertIsInstance(provider, SocialDataProvider)


if __name__ == "__main__":
    unittest.main()
