"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { addKeep, leaveKeep, markEngaged } from "@/lib/keep";
import { findMoreBatch, readComments, refreshComments, actOnFive, markCommentDone } from "@/lib/network5";
import { recordDmStarted } from "@/lib/people-flow";
import { run } from "@/lib/sql";

export async function addKeepAction(form: FormData) {
  addKeep(getDb(), {
    handle: String(form.get("handle") || ""),
    why: String(form.get("why") || ""),
    interests: String(form.get("interests") || ""),
    remindDays: Number(form.get("remind") || 0),
  });
  redirect("/people?queue=keep");
}

export async function engagedAction(form: FormData) {
  markEngaged(getDb(), Number(form.get("personId") || 0));
  redirect("/people?queue=keep");
}

export async function reviewDmAction(form: FormData) {
  leaveKeep(getDb(), Number(form.get("personId") || 0));
  redirect("/people?queue=dm_review");
}

export async function startDmAction(form: FormData) {
  recordDmStarted(getDb(), Number(form.get("personId") || 0));
  redirect("/people?queue=in_conversation");
}

export async function noteAction(form: FormData) {
  const id = Number(form.get("personId") || 0);
  const note = String(form.get("note") || "");
  const queue = String(form.get("queue") || "new_today");
  if (id) run(getDb(), "UPDATE people SET notes = ? WHERE id = ?", [note, id]);
  redirect(`/people?queue=${encodeURIComponent(queue)}`);
}

export async function checkNetworkAction() {
  redirect("/people?queue=new_today");
}

export async function networkActAction(form: FormData) {
  const action = String(form.get("action") || "");
  if (action === "n5_engaged" || action === "n5_skip" || action === "n5_not_fit") {
    actOnFive(getDb(), { username: String(form.get("username") || ""), action });
  }
  redirect("/people?queue=new_today");
}

export async function commentDoneAction(form: FormData) {
  const id = String(form.get("commentId") || "");
  const comment = readComments().find((item) => item.id === id);
  if (comment) markCommentDone(getDb(), comment);
  redirect("/people?queue=comments");
}

export async function refreshCommentsAction() {
  await refreshComments(getDb(), process.env, fetch);
  redirect("/people?queue=comments");
}

export async function findMoreAction() {
  await findMoreBatch(getDb(), process.env, fetch);
  redirect("/people?queue=new_today");
}
