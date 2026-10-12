"""SocialData REST adapter for ACC's provider-neutral People discovery."""

from datetime import datetime, timezone
import json
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from src.config import socialdata_api_key
from src.social_provider import DiscoveredAccount, PostComment, RecentPost, SocialDiscoveryError


class _SocialDataHTTPError(SocialDiscoveryError):
    def __init__(self, status):
        self.status = status
        super().__init__(f"SocialData request failed with HTTP {status}.")


class SocialDataProvider:
    """Read public X data from SocialData without leaking provider details upstream."""

    name = "socialdata"
    base_url = "https://api.socialdata.tools/twitter"

    def __init__(self, api_key=None, opener=None, timeout=20):
        self.api_key = (api_key if api_key is not None else socialdata_api_key()).strip()
        if not self.api_key:
            raise SocialDiscoveryError("SocialData is selected, but SOCIALDATA_API_KEY is not configured.")
        self.opener = opener or urlopen
        self.timeout = timeout
        self.last_comment_diagnostics = {}

    @staticmethod
    def _fetched_at():
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _identifier(value):
        if isinstance(value, bool) or value is None:
            return None
        value = str(value).strip()
        return value or None

    @staticmethod
    def _count(value):
        if isinstance(value, bool):
            return None
        if isinstance(value, int) and value >= 0:
            return value
        if isinstance(value, str) and value.isdecimal():
            return int(value)
        return None

    def _request(self, method, path, params=None, payload=None):
        url = self.base_url + path
        if params:
            url += "?" + urlencode(params)
        data = None
        headers = {"Accept": "application/json", "Authorization": f"Bearer {self.api_key}"}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = Request(url, data=data, headers=headers, method=method)
        try:
            with self.opener(request, timeout=self.timeout) as response:
                raw = response.read()
        except HTTPError as error:
            error.close()
            raise _SocialDataHTTPError(error.code) from error
        except (URLError, TimeoutError, OSError) as error:
            raise SocialDiscoveryError("SocialData could not be reached.") from error
        try:
            decoded = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise SocialDiscoveryError("SocialData returned an invalid JSON response.") from error
        if not isinstance(decoded, dict):
            raise SocialDiscoveryError("SocialData returned an unexpected response shape.")
        if decoded.get("status") == "error":
            raise SocialDiscoveryError("SocialData reported a provider error.")
        return decoded

    def _account(self, raw, endpoint):
        if not isinstance(raw, dict):
            return None
        account_id = self._identifier(raw.get("id_str", raw.get("id")))
        screen_name = raw.get("screen_name")
        if not account_id or not isinstance(screen_name, str) or not screen_name.strip():
            return None
        handle = screen_name.strip().lstrip("@")
        name = raw.get("name") if isinstance(raw.get("name"), str) else ""
        bio = raw.get("description") if isinstance(raw.get("description"), str) else ""
        return DiscoveredAccount(
            provider=self.name,
            provider_account_id=account_id,
            handle="@" + handle,
            name=name,
            bio=bio,
            follower_count=self._count(raw.get("followers_count")),
            following_count=self._count(raw.get("friends_count")),
            most_recent_post_id=self._identifier(raw.get("most_recent_post_id_str", raw.get("most_recent_post_id"))),
            profile_url=f"https://x.com/{handle}",
            fetched_at=self._fetched_at(),
            source_payload={"endpoint": endpoint, "data": raw},
        )

    def _post(self, raw, expected_account_id, page_item_count=None):
        if not isinstance(raw, dict) or not isinstance(raw.get("user"), dict):
            return None
        account_id = self._identifier(raw["user"].get("id_str", raw["user"].get("id")))
        post_id = self._identifier(raw.get("id_str", raw.get("id")))
        screen_name = raw["user"].get("screen_name")
        full_text = raw.get("full_text")
        text = full_text if isinstance(full_text, str) and full_text else raw.get("text")
        if account_id != expected_account_id or not post_id or not isinstance(screen_name, str) or not screen_name.strip() or not isinstance(text, str) or not text:
            return None
        published_at = raw.get("tweet_created_at") if isinstance(raw.get("tweet_created_at"), str) else None
        handle = screen_name.strip().lstrip("@")
        return RecentPost(
            provider=self.name,
            provider_post_id=post_id,
            provider_account_id=account_id,
            text=text,
            published_at=published_at,
            url=f"https://x.com/{handle}/status/{post_id}",
            fetched_at=self._fetched_at(),
            source_payload={
                "endpoint": "user_timeline",
                "data": raw,
                **({"page_item_count": page_item_count} if page_item_count is not None else {}),
            },
        )

    def get_account_by_handle(self, handle):
        username = handle.lstrip("@").strip()
        if not username:
            raise SocialDiscoveryError("A SocialData seed handle is required.")
        data = self._request("GET", "/user/" + quote(username, safe=""))
        account = self._account(data, "user_profile")
        if account is None:
            raise SocialDiscoveryError("SocialData returned no usable profile for the configured seed handle.")
        return account

    def search_accounts(self, queries, limit_per_query):
        results = []
        limit = max(0, int(limit_per_query))
        for query in queries:
            if not isinstance(query, str) or not query.strip() or limit == 0:
                continue
            data = self._request("GET", "/search", {"query": query, "type": "Latest"})
            tweets = data.get("tweets")
            if not isinstance(tweets, list):
                raise SocialDiscoveryError("SocialData search returned an unexpected tweets field.")
            for tweet in tweets[:limit]:
                if not isinstance(tweet, dict):
                    continue
                account = self._account(tweet.get("user"), "search_author")
                if account is not None:
                    results.append(account)
        return results

    def _individual_accounts(self, account_ids):
        accounts = []
        for account_id in account_ids:
            try:
                data = self._request("GET", "/user/" + quote(account_id, safe=""))
            except _SocialDataHTTPError as error:
                if error.status == 404:
                    continue
                raise
            account = self._account(data, "user_profile")
            if account is not None:
                accounts.append(account)
        return accounts

    def get_accounts(self, account_ids):
        ids = list(dict.fromkeys(identifier for value in account_ids if (identifier := self._identifier(value))))
        accounts = []
        for start in range(0, len(ids), 100):
            batch = ids[start:start + 100]
            try:
                data = self._request("POST", "/users-by-ids", payload={"ids": batch})
            except _SocialDataHTTPError as error:
                if error.status != 403:
                    raise
                accounts.extend(self._individual_accounts(batch))
                continue
            users = data.get("users")
            if not isinstance(users, list):
                raise SocialDiscoveryError("SocialData profile batch returned an unexpected users field.")
            for raw in users:
                account = self._account(raw, "user_profiles_by_id")
                if account is not None:
                    accounts.append(account)
        return accounts

    def get_recent_posts(self, account_ids, limit_per_account):
        posts = []
        limit = max(0, int(limit_per_account))
        if limit == 0:
            return posts
        ids = list(dict.fromkeys(identifier for value in account_ids if (identifier := self._identifier(value))))
        for account_id in ids:
            try:
                data = self._request("GET", "/user/" + quote(account_id, safe="") + "/tweets")
            except _SocialDataHTTPError as error:
                if error.status == 404:
                    continue
                raise
            tweets = data.get("tweets")
            if not isinstance(tweets, list):
                raise SocialDiscoveryError("SocialData timeline returned an unexpected tweets field.")
            accepted = 0
            for raw in tweets:
                post = self._post(raw, account_id, len(tweets))
                if post is not None:
                    posts.append(post)
                    accepted += 1
                    if accepted >= limit:
                        break
        return posts

    def get_post_comments(self, post_ids, limit_per_post):
        comments = []
        self.last_comment_diagnostics = {}
        limit = max(0, int(limit_per_post))
        if limit == 0:
            return comments
        ids = list(dict.fromkeys(identifier for value in post_ids if (identifier := self._identifier(value))))
        for post_id in ids:
            try:
                data = self._request("GET", "/tweets/" + quote(post_id, safe="") + "/comments")
            except _SocialDataHTTPError as error:
                if error.status == 404:
                    self.last_comment_diagnostics[post_id] = {
                        "outcome": "not_found", "http_status": 404, "provider_comments_returned": 0,
                        "accepted_direct_comments": 0, "rejected": {},
                    }
                    continue
                raise
            tweets = data.get("tweets")
            if not isinstance(tweets, list):
                raise SocialDiscoveryError("SocialData comments returned an unexpected tweets field.")
            accepted = 0
            rejected = {}
            for raw in tweets:
                if not isinstance(raw, dict):
                    rejected["invalid_item"] = rejected.get("invalid_item", 0) + 1
                    continue
                parent_id = self._identifier(raw.get("in_reply_to_status_id_str", raw.get("in_reply_to_status_id")))
                if parent_id != post_id:
                    rejected["wrong_parent_id"] = rejected.get("wrong_parent_id", 0) + 1
                    continue
                comment_id = self._identifier(raw.get("id_str", raw.get("id")))
                if not comment_id:
                    rejected["missing_comment_id"] = rejected.get("missing_comment_id", 0) + 1
                    continue
                full_text = raw.get("full_text")
                text = full_text if isinstance(full_text, str) and full_text else raw.get("text")
                author = self._account(raw.get("user"), "tweet_comment_author")
                if author is None:
                    rejected["missing_author"] = rejected.get("missing_author", 0) + 1
                    continue
                if not isinstance(text, str) or not text:
                    rejected["missing_text"] = rejected.get("missing_text", 0) + 1
                    continue
                if accepted >= limit:
                    rejected["local_limit"] = rejected.get("local_limit", 0) + 1
                    continue
                comments.append(PostComment(
                    provider=self.name,
                    provider_comment_id=comment_id,
                    provider_post_id=post_id,
                    author=author,
                    text=text,
                    published_at=raw.get("tweet_created_at") if isinstance(raw.get("tweet_created_at"), str) else None,
                    url=f"https://x.com/{author.handle.lstrip('@')}/status/{comment_id}",
                    fetched_at=self._fetched_at(),
                    source_payload={"endpoint": "tweet_comments", "data": raw},
                ))
                accepted += 1
            self.last_comment_diagnostics[post_id] = {
                "outcome": "ok", "http_status": 200, "provider_comments_returned": len(tweets),
                "accepted_direct_comments": accepted, "rejected": rejected,
            }
        return comments
