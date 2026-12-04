import assert from "node:assert/strict";
import test from "node:test";
import { aiFromEnv } from "../lib/ai";
import { parseModelJson } from "../lib/text";

test("AI stays off and does not call the network without a key", async () => {
  let called = false;
  const ai = aiFromEnv({ ACC_AI_API_KEY: "  " }, async () => {
    called = true;
    throw new Error("network");
  });
  assert.equal(ai.configured, false);
  await assert.rejects(() => ai.complete([{ role: "user", content: "hi" }]), /not configured/);
  assert.equal(called, false);
});

test("AI posts only to the configured OpenAI-compatible URL", async () => {
  let seen: { url: string; auth: string; model: string } | undefined;
  const ai = aiFromEnv(
    {
      ACC_AI_API_KEY: "test-key",
      ACC_AI_BASE_URL: "http://127.0.0.1:9/v1/",
      ACC_AI_MODEL: "mock-model",
    },
    async (url, init) => {
      const body = JSON.parse(String(init?.body));
      const headers = init?.headers as Record<string, string>;
      seen = { url: String(url), auth: headers.Authorization, model: body.model };
      return new Response(JSON.stringify({ choices: [{ message: { content: "{\"ok\":true}" } }] }), { status: 200 });
    },
  );
  assert.equal(await ai.complete([{ role: "user", content: "ping" }]), "{\"ok\":true}");
  assert.equal(seen?.url, "http://127.0.0.1:9/v1/chat/completions");
  assert.equal(seen?.auth, "Bearer test-key");
  assert.equal(seen?.model, "mock-model");
});

test("parseModelJson reads fenced JSON", () => {
  const parsed = parseModelJson("```json\n{\"replies\":[\"one\",\"two\"]}\n```") as { replies: string[] };
  assert.deepEqual(parsed.replies, ["one", "two"]);
});
