import assert from "node:assert/strict";
import test from "node:test";
import { beehiivConfig, beehiivHealth, parseSubscription, type BeehiivSubscription } from "../lib/beehiiv";
import { latestSnapshot, listAssets, refreshSubscribers, replaceSubscribersForTests, saveAsset, seedBaseline, subscriberStates, weeklySubscribers } from "../lib/growth";
import { assetIdForDraft, subscribeUrl } from "../lib/subscribe-link";
import { tempDb } from "./helpers";

test("a missing Beehiiv key is a gap, and the baseline stores the 16 Nov numbers once", () => {
  assert.equal(beehiivConfig({}), null);
  const db = tempDb();
  seedBaseline(db);
  seedBaseline(db);
  const snapshot = latestSnapshot(db);
  assert.ok(snapshot);
  assert.equal(snapshot.source, "baseline");
  assert.equal(snapshot.active, 105);
  assert.equal(snapshot.new7, 0);
  assert.equal(snapshot.churned7, 3);
  assert.equal(snapshot.net7, -3);
  assert.equal(snapshot.openRate, 0.2718);
  assert.equal(snapshot.clickRate, 0);
  assert.equal(snapshot.acquisition.find((row) => row.source === "import direct")?.count, 53);
  assert.equal(snapshot.acquisition.find((row) => row.source === "website t.co referral")?.count, 13);
});

test("UTM links use the subscribe base and match a signup to the asset", async () => {
  const id = assetIdForDraft("_waela", "distribution", 1);
  assert.equal(id, "dm-waela-distribution-v1");
  assert.equal(
    subscribeUrl({ medium: "dm", playbook: "networking", assetId: id }),
    "https://vaibhavvb.beehiiv.com/subscribe?utm_source=x&utm_medium=dm&utm_campaign=networking&utm_content=dm-waela-distribution-v1",
  );
  const db = tempDb();
  saveAsset(db, { id, playbook: "networking", name: "Waela DM" });
  const sub: BeehiivSubscription = {
    id: "sub_1",
    email: "a@example.com",
    status: "active",
    createdAt: "2026-10-01T00:00:00.000Z",
    utmSource: "x",
    utmMedium: "dm",
    utmCampaign: "networking",
    utmContent: id,
    referringSite: "",
    opens: 1,
    clicks: 0,
    statsKnown: true,
  };
  replaceSubscribersForTests(db, [sub], "2026-11-16T12:10:00+05:30");
  const asset = listAssets(db).find((row) => row.id === id);
  assert.ok(asset);
  assert.equal(asset.signups, 1);
  assert.equal(asset.confirmed, 1);
  assert.equal(asset.qualifiedActive, 1);
  const weeks = weeklySubscribers(db);
  assert.equal(weeks[0].playbook, "networking");
  assert.equal(weeks[0].signups, 1);
});

test("qualified active stays unknown when Beehiiv has no per-subscriber stats", () => {
  const young = subscriberStates({ status: "active", createdAt: "2026-11-10T00:00:00.000Z", today: "2026-11-16", statsKnown: true, opens: 2, clicks: 0 });
  assert.equal(young.qualifiedActive, "no");
  const unknown = subscriberStates({ status: "active", createdAt: "2026-10-01T00:00:00.000Z", today: "2026-11-16", statsKnown: false, opens: null, clicks: null });
  assert.equal(unknown.qualifiedActive, "unknown");
  assert.equal(unknown.active, "yes");
  const pending = subscriberStates({ status: "pending", createdAt: "2026-10-01T00:00:00.000Z", today: "2026-11-16", statsKnown: false, opens: null, clicks: null });
  assert.equal(pending.confirmed, "no");
  const blank = subscriberStates({ status: "", createdAt: "", today: "2026-11-16", statsKnown: false, opens: null, clicks: null });
  assert.equal(blank.optedIn, "unknown");
  assert.equal(blank.active, "unknown");
});

test("a mocked Beehiiv pull stores subscriptions and leaves churn unknown", async () => {
  const db = tempDb();
  const payload = {
    data: [{
      id: "sub_live",
      email: "b@example.com",
      status: "active",
      created: 1761000000,
      utm_source: "x",
      utm_medium: "organic",
      utm_campaign: "x-howto",
      utm_content: "asset-howto",
      stats: { unique_opens: 0, unique_clicks: 0 },
    }],
    total_pages: 1,
  };
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    calls.push(`${String(input)} ${headers.get("authorization") || ""}`);
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  const result = await refreshSubscribers(db, { BEEHIIV_API_KEY: "test-key", BEEHIIV_PUBLICATION_ID: "pub_test" }, fetchImpl, "2026-11-16");
  assert.equal(result.pulled, 1);
  assert.match(calls[0], /publications\/pub_test\/subscriptions/);
  assert.match(calls[0], /Bearer test-key/);
  const live = latestSnapshot(db);
  assert.ok(live);
  assert.equal(live.source, "live");
  assert.equal(live.active, 1);
  assert.equal(live.churned7, null);
  const parsed = parseSubscription({ id: "sub_gap", status: "active", created: "2026-11-01T00:00:00.000Z" });
  assert.ok(parsed);
  assert.equal(parsed.statsKnown, false);
  await assert.rejects(() => refreshSubscribers(db, {}, fetchImpl, "2026-11-16"), /Beehiiv key/);
});

test("the Beehiiv health check returns counts only and never the key or an email", async () => {
  const missing = await beehiivHealth({}, async () => {
    throw new Error("should not fetch");
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.publication_id, "pub_11a227d2-ffb0-41bb-a2a6-51da74225fe0");
  assert.equal(missing.error, "Add your Beehiiv key.");
  const secret = "bh_test_secret_value";
  const payload = {
    data: [
      { id: "sub_a", email: "secret-person@example.com", status: "active", created: 1761000000, utm_source: "x", utm_content: "dm-waela-distribution-v1" },
      { id: "sub_b", email: "other-person@example.com", status: "pending", created: 1761000000 },
    ],
    total_pages: 1,
  };
  const healthy = await beehiivHealth({ BEEHIIV_API_KEY: secret, BEEHIIV_PUBLICATION_ID: "pub_test" }, async () => new Response(JSON.stringify(payload), { status: 200 }));
  const encoded = JSON.stringify(healthy);
  assert.equal(healthy.ok, true);
  assert.equal(healthy.publication_id, "pub_test");
  assert.equal(healthy.active_subscribers, 1);
  assert.equal(healthy.fetched_subscriptions, 2);
  assert.equal(healthy.with_utm, 1);
  assert.equal(encoded.includes("example.com"), false);
  assert.equal(encoded.includes(secret), false);
  assert.equal("error" in healthy, false);
  const failed = await beehiivHealth({ BEEHIIV_API_KEY: secret }, async () => {
    throw new Error(`request failed for ${secret}`);
  });
  assert.equal(failed.ok, false);
  assert.equal(JSON.stringify(failed).includes(secret), false);
  assert.match(failed.error || "", /redacted/);
});
