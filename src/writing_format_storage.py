"""Read-only format readiness; never install or repair storage on startup."""
SHORT_TABLES = frozenset({
    "writing_drafts", "writing_generation_batches", "writing_generation_items",
    "posts_conversation_authorizations", "posts_voice_preferences", "posts_storage_features",
    "conversation_writing_batches", "conversation_writing_drafts",
    "conversation_writing_items", "conversation_writing_selections",
})
LONG_TABLES = frozenset({"long_post_batches", "long_post_drafts", "long_post_selections"})
NEWSLETTER_TABLES = frozenset({
    "newsletter_batches", "newsletter_batch_sources", "newsletter_selections", "newsletter_drafts",
})


def readiness(tables, features):
    tables = frozenset(tables)
    short = SHORT_TABLES <= tables and features.get("conversation_writing") == 1
    long = short and LONG_TABLES <= tables and features.get("long_posts") == 1
    newsletter = long and NEWSLETTER_TABLES <= tables and features.get("newsletter") == 1
    return {"short": short, "long": long, "newsletter": newsletter}
