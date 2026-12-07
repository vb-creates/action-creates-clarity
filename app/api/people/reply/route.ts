import { getDb } from "@/lib/db";
import { readPeopleReplyResult } from "@/lib/people-workspace/reply-writer";

export async function GET(request: Request) {
  if (process.env.ACC_UNIFIED_SHELL !== "1") return new Response(null, {status:404});
  const postId = new URL(request.url).searchParams.get("post") || "";
  if (!/^\d{1,25}$/u.test(postId)) return new Response(null, {status:400});
  return Response.json(await readPeopleReplyResult(getDb(), process.env, fetch, postId), {headers:{"Cache-Control":"no-store"}});
}
