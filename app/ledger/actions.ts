"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { refreshSubscribers, saveAsset, seedBaseline, setDecision } from "@/lib/growth";

export async function saveAssetAction(formData: FormData) {
  const db = getDb();
  seedBaseline(db);
  try {
    saveAsset(db, {
      playbook: String(formData.get("playbook") || ""),
      name: String(formData.get("name") || ""),
      effort: String(formData.get("effort") || ""),
    });
  } catch (error) {
    redirect(`/ledger?error=${encodeURIComponent(error instanceof Error ? error.message : "Could not save the asset.")}`);
  }
  redirect("/ledger?saved=asset");
}

export async function decideAction(formData: FormData) {
  const db = getDb();
  setDecision(db, String(formData.get("id") || ""), String(formData.get("decision") || ""));
  redirect("/ledger?saved=decision");
}

export async function refreshBeehiivAction() {
  const db = getDb();
  seedBaseline(db);
  try {
    await refreshSubscribers(db, process.env, fetch);
  } catch (error) {
    redirect(`/ledger?error=${encodeURIComponent(error instanceof Error ? error.message : "Beehiiv refresh failed.")}`);
  }
  redirect("/ledger?saved=beehiiv");
}
