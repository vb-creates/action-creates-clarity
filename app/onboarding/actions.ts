"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { saveAllowlist, syncAllowlist } from "@/lib/knowledge";
import { allowlist } from "@/lib/knowledge";
import { createHandoff } from "@/lib/handoff";
import { getDirection, saveDirection } from "@/lib/onboarding";
import { errMsg } from "@/lib/text";

function bail(error: unknown): never {
  redirect(`/onboarding?error=${encodeURIComponent(errMsg(error))}`);
}

export async function onboardingAction(formData: FormData) {
  const step = Number(formData.get("step") || 0);
  const intent = String(formData.get("intent") || "next");
  const db = getDb();
  let next = "/onboarding";
  try {
    if (intent === "x") {
      const from = String(formData.get("from") || "");
      const onboarding = from === "onboarding";
      const handoff = createHandoff(db, {
        kind: "x_sign_in",
        instruction: "Sign in to X, then come back.",
        buttonLabel: "Sign in to X",
        openUrl: `/api/x/start?from=${onboarding ? "onboarding" : "settings"}`,
        resumePath: onboarding ? "/onboarding" : "/settings",
        checkKind: "x_oauth",
        context: onboarding ? { onboarding: "1", step: "0" } : {},
      });
      next = `/handoff/${handoff.id}`;
    } else if (intent === "notion") {
      const handoff = createHandoff(db, {
        kind: "notion",
        instruction: "Connect Notion, then come back.",
        buttonLabel: "Open Notion",
        openUrl: "https://www.notion.so/profile/integrations",
        resumePath: "/onboarding",
        checkKind: "notion",
        context: { onboarding: "1", step: "5" },
      });
      next = `/handoff/${handoff.id}`;
    } else if (intent === "skip") {
      saveDirection(db, { skipped: true, completed: false, reopened: false });
      next = "/";
    } else if (intent === "back") {
      saveDirection(db, { step: Math.max(0, step - 1) });
    } else if (intent === "sync") {
      const extra = String(formData.get("notion") || "").trim();
      if (extra) saveAllowlist(db, `${allowlist(db)}\n${extra}`);
      await syncAllowlist(db);
      saveDirection(db, { step: 5 });
      next = "/onboarding?saved=sync";
    } else if (step === 1) {
      saveDirection(db, { name: String(formData.get("name") || ""), step: 2 });
    } else if (step === 2) {
      saveDirection(db, {
        goals: formData.getAll("goals").map(String),
        customGoal: String(formData.get("customGoal") || ""),
        step: 3,
      });
    } else if (step === 3) {
      saveDirection(db, { interests: formData.getAll("interests").map(String).slice(0, 3), step: 4 });
    } else if (step === 4) {
      const picked = formData.getAll("influence").map(String);
      const typed = String(formData.get("influences") || "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      saveDirection(db, { influences: [...picked, ...typed], step: 5 });
    } else if (step === 5) {
      const current = getDirection(db);
      const extra = String(formData.get("notion") || "").trim();
      if (extra) saveAllowlist(db, `${allowlist(db)}\n${extra}`);
      saveDirection(db, { pastPosts: String(formData.get("pastPosts") || current.pastPosts), step: 6 });
    } else if (step === 6) {
      const duration = Number(formData.get("duration") || 90);
      saveDirection(db, {
        duration: duration === 60 ? 60 : 90,
        pace: String(formData.get("pace") || "Modest"),
        step: 7,
      });
    } else if (step === 0) {
      saveDirection(db, { step: 1 });
    } else if (step === 7) {
      saveDirection(db, { completed: true, skipped: false, reopened: false, step: 7 });
      next = "/";
    }
  } catch (error) {
    bail(error);
  }
  revalidatePath("/");
  revalidatePath("/onboarding");
  redirect(next);
}

export async function reopenOnboardingAction() {
  saveDirection(getDb(), { reopened: true, step: 0, completed: false, skipped: false });
  redirect("/onboarding");
}
