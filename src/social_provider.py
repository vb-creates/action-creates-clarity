"""Provider-neutral social discovery contracts. Adapters never leak provider payloads into ACC logic."""

from dataclasses import dataclass
from typing import Protocol


class SocialDiscoveryError(RuntimeError):
    """A provider-local failure that must not affect ACC's core daily result."""


@dataclass(frozen=True)
class DiscoveredAccount:
    provider: str
    provider_account_id: str
    handle: str
    name: str
    bio: str
    follower_count: int | None
    following_count: int | None
    most_recent_post_id: str | None
    profile_url: str
    fetched_at: str
    source_payload: dict


@dataclass(frozen=True)
class RecentPost:
    provider: str
    provider_post_id: str
    provider_account_id: str
    text: str
    published_at: str | None
    url: str
    fetched_at: str
    source_payload: dict


@dataclass(frozen=True)
class PostComment:
    provider: str
    provider_comment_id: str
    provider_post_id: str
    author: DiscoveredAccount
    text: str
    published_at: str | None
    url: str
    fetched_at: str
    source_payload: dict


class SocialProvider(Protocol):
    name: str

    def get_account_by_handle(self, handle: str) -> DiscoveredAccount: ...

    def search_accounts(self, queries: list[str], limit_per_query: int) -> list[DiscoveredAccount]: ...

    def get_accounts(self, account_ids: list[str]) -> list[DiscoveredAccount]: ...

    def get_recent_posts(self, account_ids: list[str], limit_per_account: int) -> list[RecentPost]: ...

    def get_post_comments(self, post_ids: list[str], limit_per_post: int) -> list[PostComment]: ...
