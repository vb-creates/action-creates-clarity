import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type DB } from "../lib/db";
import type { Ai, ChatMessage } from "../lib/types";

export function tempDb(): DB {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-"));
  return openDatabase(path.join(dir, "acc.sqlite"));
}

export function requiredPersonId(db: DB, handle: string): number {
  const person = db.prepare("SELECT id FROM people WHERE handle = ?").get(handle);
  assert.ok(person, `Missing fixture person: ${handle}`);
  assert.ok(typeof person.id === "number" && Number.isSafeInteger(person.id), `Invalid fixture ID for ${handle}`);
  return person.id;
}

export function fakeAi(responder: (messages: ChatMessage[]) => string): Ai {
  return {
    configured: true,
    model: "mock",
    async complete(messages) {
      return responder(messages);
    },
  };
}

export const manualAi: Ai = {
  configured: false,
  model: "",
  async complete() {
    throw new Error("AI is not configured.");
  },
};

export const profileInput = {
  whoHelp: "Solo founders selling a productized service",
  problem: "They post into the void and miss buyers already talking",
  keywords: "solo founder\nfinding customers\nproductized service",
  voice: "Short, specific, warm. No pitch.",
  examples: "I answer people who already said what hurt.",
};
