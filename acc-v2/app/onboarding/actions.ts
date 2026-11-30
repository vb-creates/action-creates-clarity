"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readGoal, readIdentity, readMinutes, readPosts, readTopics } from "@/components/setup/form-data";
import { addVoiceSample, saveProfile } from "@/lib/store";

export async function completeOnboarding(formData: FormData): Promise<void> {
  const identity = readIdentity(formData);
  if (!identity.name || !identity.handle) redirect("/onboarding?missing=1");

  saveProfile({
    ...identity,
    ...readGoal(formData),
    ...readTopics(formData),
    ...readMinutes(formData),
    onboarded: true,
  });
  for (const post of readPosts(formData)) addVoiceSample(post, "onboarding");

  revalidatePath("/", "layout");
  redirect("/");
}
