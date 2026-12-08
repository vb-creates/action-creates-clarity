"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { unblockHandle } from "@/lib/taste";

export async function unblockTasteAction(form: FormData) {
  unblockHandle(getDb(), String(form.get("handle") || ""));
  redirect("/settings?saved=taste");
}
