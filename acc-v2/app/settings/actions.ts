"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  readGoal,
  readIdentity,
  readMinutes,
  readText,
  readTopics,
  readVoiceNotes,
} from "@/components/setup/form-data";
import { addVoiceSample, deleteVoiceSample, resetAll, saveProfile } from "@/lib/store";
import type { Profile } from "@/lib/types";

function saveAndReturn(patch: Partial<Profile>): never {
  saveProfile(patch);
  return backToSettings();
}

function backToSettings(): never {
  revalidatePath("/", "layout");
  redirect("/settings?saved=1");
}

export async function saveIdentity(formData: FormData): Promise<void> {
  const identity = readIdentity(formData);
  if (!identity.name || !identity.handle) redirect("/settings?missing=1");
  saveAndReturn(identity);
}

export async function saveGoal(formData: FormData): Promise<void> {
  saveAndReturn(readGoal(formData));
}

export async function saveTopics(formData: FormData): Promise<void> {
  saveAndReturn(readTopics(formData));
}

export async function saveMinutes(formData: FormData): Promise<void> {
  saveAndReturn(readMinutes(formData));
}

export async function saveVoiceNotes(formData: FormData): Promise<void> {
  saveAndReturn(readVoiceNotes(formData));
}

export async function addSample(formData: FormData): Promise<void> {
  addVoiceSample(readText(formData, "sample"), "onboarding");
  backToSettings();
}

export async function deleteSample(formData: FormData): Promise<void> {
  const id = Number(readText(formData, "id"));
  if (Number.isInteger(id)) deleteVoiceSample(id);
  backToSettings();
}

export async function deleteEverything(formData: FormData): Promise<void> {
  if (readText(formData, "confirm") !== "DELETE") redirect("/settings");
  resetAll();
  revalidatePath("/", "layout");
  redirect("/onboarding");
}
