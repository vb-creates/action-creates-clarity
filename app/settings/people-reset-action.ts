"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { resetPeopleWorkspace } from "@/lib/people-workspace-reset";
import { publishTasteIssue, releasePerson } from "@/lib/taste";
import { setSetting } from "@/lib/sql";

export async function resetPeopleAction(form: FormData) {
  if (String(form.get("confirm") || "") !== "reset people") {
    redirect("/settings?error=Type reset people to archive the queues.");
  }
  resetPeopleWorkspace(getDb(), {
    publish: (taste) => { void publishTasteIssue(taste); },
  });
  redirect("/settings?saved=people-reset");
}

export async function resumeDiscoveryAction(form: FormData) {
  if (String(form.get("confirm") || "") !== "resume discovery") {
    redirect("/settings?error=Type resume discovery to allow the next morning batch.");
  }
  setSetting(getDb(), "discovery_hold", "0");
  redirect("/settings?saved=discovery");
}

export async function releasePersonAction(form: FormData) {
  releasePerson(getDb(), String(form.get("handle") || ""));
  redirect("/settings?saved=taste");
}
