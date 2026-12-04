"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { finishHandoff } from "@/lib/handoff";
import { errMsg } from "@/lib/text";

export async function finishHandoffAction(formData: FormData) {
  const id = Number(formData.get("id"));
  let result;
  try {
    result = await finishHandoff(getDb(), id);
  } catch (error) {
    redirect(`/handoff/${id}?error=${encodeURIComponent(errMsg(error))}`);
  }
  revalidatePath("/");
  revalidatePath("/posts");
  revalidatePath("/discover");
  revalidatePath("/replies");
  revalidatePath("/people");
  if (result.done) redirect(result.resumePath);
  redirect(`/handoff/${id}?error=${encodeURIComponent(result.message)}`);
}
