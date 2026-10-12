import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class PeopleUiTests(unittest.TestCase):
    def test_people_workflow_uses_provider_ids_for_exact_x_reply_targets(self):
        script = (ROOT / "src" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn('in_reply_to=${encodeURIComponent(postId)}', script)
        self.assertIn('peopleReplyEditor("Your reply", anchorPost.provider_post_id', script)
        self.assertIn('peopleReplyEditor("Your reply", comment.provider_comment_id', script)
        self.assertIn('peopleReplyEditor("Your reply", post.provider_post_id', script)
        self.assertIn("ACC opens the correct X reply composer. You publish manually on X.", script)
        self.assertIn("Offline fixture preview — no live X data was requested.", script)

    def test_people_progress_is_explicit_and_does_not_claim_opening_x_publishes(self):
        script = (ROOT / "src" / "static" / "app.js").read_text(encoding="utf-8")
        for label in ("Replied to Dan", "Replied to commenter", "Engaged with their posts", "Followed"):
            self.assertIn(label, script)
        self.assertIn("Opening X does not mark anything as complete.", script)
        self.assertIn("/api/networking/${encodeURIComponent(item.id)}/progress", script)


if __name__ == "__main__":
    unittest.main()
