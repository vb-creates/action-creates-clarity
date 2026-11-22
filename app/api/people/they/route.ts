import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { theyReplied } from "@/lib/people-flow";

export async function POST(request: Request) {
  const form = await request.formData();
  theyReplied(getDb(), Number(form.get("personId") || 0));
  redirect("/people?queue=keep");
}
