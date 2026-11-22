import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { finishComment, readComments } from "@/lib/network5";

export async function POST(request: Request) {
  const form = await request.formData();
  finishComment(getDb(), String(form.get("commentId") || ""), readComments());
  redirect("/people?queue=comments");
}
