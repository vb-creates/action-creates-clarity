import { PostEditor } from "@/components/write/post-editor";
import { aiStatus } from "@/lib/ai";
import { starters } from "@/lib/drafts";
import { listMyPosts } from "@/lib/store";
import type { MyPost } from "@/lib/types";

/** The open drafts made from the same note, in the order they were offered. */
function draftsFromSameNote(post: MyPost): string[] {
  if (post.journalId === null) return [];
  const siblings = listMyPosts("draft")
    .filter((other) => other.journalId === post.journalId)
    .map((other) => other.draftText)
    .filter((text) => text.trim() !== "");
  return [...new Set(siblings)];
}

/** One of the user's own post drafts. Stands alone: used on Write and on the Queue. */
export function PostCard({ post }: { post: MyPost }) {
  const openers = aiStatus().on ? [] : starters("post");
  return <PostEditor id={post.id} initialText={post.text} choices={draftsFromSameNote(post)} openers={openers} />;
}
