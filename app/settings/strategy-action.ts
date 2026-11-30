"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { setSetting } from "@/lib/sql";

export async function saveContentStrategyAction(form: FormData) {
  const raw = String(form.get("pageId") || "").trim();
  const hex = raw.replaceAll("-", "");
  if (raw && !/^[0-9a-f]{32}$/i.test(hex)) redirect("/settings?error=That strategy page id is not a Notion id.");
  setSetting(getDb(), "content_strategy_page_id", raw);
  redirect("/settings?saved=strategy");
}
