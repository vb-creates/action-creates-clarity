"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { dailyDirections, prepareDirectionArticle } from "@/lib/daily-direction";

export async function developDirectionAction(form: FormData) {
  const db = getDb();
  const id = String(form.get("direction") || "");
  const item = dailyDirections(db).find(direction => direction.id === id);
  if (!item) redirect("/content?tab=journal#daily-direction");
  const article = prepareDirectionArticle(db, item);
  redirect("/content?tab=journal&article=" + article);
}
