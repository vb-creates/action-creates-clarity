"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { saveMemory } from "@/lib/dm-memory";
import { istStamp } from "@/lib/ist";

export async function saveMemoryAction(formData: FormData) {
  const personId = Number(formData.get("personId"));
  if (!personId) redirect("/people");
  saveMemory(getDb(), personId, {
    said: String(formData.get("said") || ""),
    goals: String(formData.get("goals") || ""),
    problems: String(formData.get("problems") || ""),
    promises: String(formData.get("promises") || ""),
    excitement: String(formData.get("excitement") || ""),
    valueGiven: String(formData.get("valueGiven") || ""),
    asks: String(formData.get("asks") || ""),
    responses: String(formData.get("responses") || ""),
    newsletterAttribution: String(formData.get("newsletterAttribution") || ""),
  }, istStamp());
  redirect(`/people/${personId}?saved=memory`);
}
