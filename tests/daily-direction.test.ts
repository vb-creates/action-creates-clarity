import assert from "node:assert/strict";
import test from "node:test";
import { articleView } from "../lib/article-store";
import { addIdea, saveJournal } from "../lib/content";
import { dailyDirections, prepareDirectionArticle, rememberDirections } from "../lib/daily-direction";
import { istDate } from "../lib/ist";
import { getSetting, setSetting } from "../lib/sql";
import { importStudy } from "../lib/study";
import { tempDb } from "./helpers";

const empty = { comments: [], replies: [] };
const clock = new Date("2026-12-03T23:59:58+05:30");
const tomorrow = new Date("2026-12-04T00:00:02+05:30");
const old = "2026-11-10T09:00:00+05:30";
const updated = "2026-12-03T08:00:00+05:30";

function sources(db: ReturnType<typeof tempDb>, entries: { label: string; body: string; edit: string; role?: string; excluded?: boolean }[]) {
  const graph: Record<string, object> = {};
  const ids: string[] = [];
  entries.forEach((entry, index) => {
    const id = "88330000-1234-1234-1234-" + String(index + 1).padStart(12, "0");
    const url = "https://www.notion.so/" + id;
    if (!entry.excluded) ids.push(id);
    graph[id] = { id, root: id, title: entry.label, url, edited: entry.edit, role: entry.role || "external knowledge", children: [] };
    db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,body,synced_at) VALUES(?,?,?,?,?)")
      .run(id, entry.label, url, entry.body, updated);
  });
  setSetting(db, "notion_allowlist", ids.join("\n"));
  setSetting(db, "notion_sync_graph_v1", JSON.stringify(graph));
}

test("directions connect a recent observation to the relevant passage deep in an older document", () => {
  const db = tempDb();
  const id = saveJournal(db, "Why did our compostable trays buckle during transport in humid weather? The dry samples stayed rigid on the shelf.", undefined, new Date(updated));
  sources(db, [
    { label: "Materials manual", body: "The introduction covers paper sizing and printer settings.\n\n".repeat(30) +
      "Compostable trays may buckle in humid transport when the fibres absorb moisture. Measure compression after conditioning the sample to the delivery environment.", edit: old },
    { label: "New piano practice", body: "Arpeggio practice builds rhythmic control between the hands.", edit: updated },
    { label: "Unshared notes", body: "The definitive account of compostable trays that buckle during humid transport.", edit: updated, excluded: true },
    { label: "House writing style", body: "These compostable trays buckle during transport in humid weather.", edit: updated, role: "writing guidance" },
    { label: "ACC brief 88330000-1234-1234-1234-000000000010", body: "Compostable trays buckle in humid transport once the fibre softens.", edit: updated },
    { label: "Local storage troubleshooting", body: "Passwords:\nA private value should never appear in a recommendation. Compostable trays buckle during humid transport.", edit: updated },
  ]);
  const ideas = dailyDirections(db, clock, { feeds: empty });
  assert.equal(ideas[0].source.id, "journal:" + id);
  assert.match(ideas[0].question, /Why did our compostable trays buckle/);
  assert.equal(ideas[0].reading?.label, "Materials manual");
  assert.match(ideas[0].reading?.excerpt || "", /absorb moisture/);
  assert.ok(ideas[0].reading?.shortened);
  assert.doesNotMatch(JSON.stringify(ideas), /Unshared notes|House writing style|Local storage troubleshooting|private value|ACC brief/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM article_requests").get()?.n, 0);
  db.close();
});

test("India day rollover keeps the next shortlist distinct, including repeated arguments in other records", () => {
  const db = tempDb();
  saveJournal(db, "A wooden jig solved the uneven alignment of the hinges during furniture assembly.", undefined, new Date(updated));
  addIdea(db, "An experiment about bee navigation and how sunlight affects hive migration.", "you", "", new Date(updated));
  const today = dailyDirections(db, clock, { feeds: empty });
  assert.equal(today.length, 2);
  rememberDirections(db, istDate(clock), today);
  assert.deepEqual(dailyDirections(db, clock, { feeds: empty }), today);
  addIdea(db, "A wooden jig solved the uneven alignment of hinges during furniture assembly.", "you", "", tomorrow);
  addIdea(db, "Why does a small pond freeze unevenly when trees shade one edge?", "you", "", tomorrow);
  const next = dailyDirections(db, tomorrow, { feeds: empty });
  assert.equal(next.length, 1);
  assert.match(next[0].source.excerpt, /small pond/);
  rememberDirections(db, istDate(tomorrow), next);
  assert.doesNotMatch(getSetting(db, "daily_content_directions"), /hinges|assembly|small pond/);
  db.close();
});

test("new local evidence refreshes the same day, and opening Article Prep preserves existing writing", () => {
  const db = tempDb();
  assert.deepEqual(dailyDirections(db, clock, { feeds: empty }), []);
  addIdea(db, "Explore whether colour contrast makes railway maps harder to read in dim stations.", "you", "", new Date(updated));
  const [item] = dailyDirections(db, clock, { feeds: empty });
  assert.ok(item);
  const id = prepareDirectionArticle(db, item, clock);
  const view = articleView(db, id)!;
  assert.equal(view.topic, item.subject);
  assert.match(view.notes, /railway maps/);
  db.prepare("UPDATE article_projects SET notes=? WHERE id=?").run("Independent founder edits", id);
  assert.equal(prepareDirectionArticle(db, item, clock), id);
  assert.equal(articleView(db, id)?.notes, "Independent founder edits");
  assert.equal(db.prepare("SELECT count(*) AS n FROM article_requests").get()?.n, 0);
  db.close();
});

test("stored public replies are evidence; future replies and incomplete posts are excluded", () => {
  const db = tempDb();
  db.prepare("INSERT INTO content_posts(id,text,created_at,text_state) VALUES(?,?,?,'preview')")
    .run("1234", "An incomplete parent post about the fermentation schedule for bread.", old);
  const feed = (id: string, text: string, created_at: string) => ({
    id, url: "https://x.com/Reader/status/" + id, text, created_at,
    author: { username: "Reader", name: "Reader", followers: 0 }, on_post: { id: "1234", url: "https://x.com/VaibhavCreates/status/1234", text: "" },
  });
  const examples = [
    { handle: "thedankoe", link: "https://x.com/thedankoe/status/2001", format: "short_post",
      text: "A carpenter checks the narrow door first. That one constraint tells her how much of the frame can arrive assembled.",
      text_state: "full", created_at: updated, missing: [], analysis: { steps: ["Begin with one concrete constraint", "Show which decision it changes"] } },
    { handle: "thedankoe", link: "https://x.com/thedankoe/status/2002", format: "short_post",
      excerpt: "Does fermentation work in a much colder kitchen?", text_state: "excerpt", created_at: updated,
      missing: ["full_post_text"], analysis: { steps: ["Private creator preview"] } },
  ];
  importStudy(db, examples, true);
  for (const row of examples) db.prepare("INSERT INTO study_sources(id,link,stamp,raw) VALUES(?,?,?,?)")
    .run(row.link.split("/").at(-1)!, row.link, updated, JSON.stringify(row));
  const [item] = dailyDirections(db, clock, { feeds: { replies: [], comments: [
    feed("9876", "Does the same fermentation schedule work in a much colder kitchen?", updated),
    feed("9877", "Will a future experiment compare rye with regular bread flour?", tomorrow.toISOString()),
  ] } });
  assert.equal(item.source.id, "reply:9876");
  assert.match(item.question, /much colder kitchen/);
  assert.equal(item.reading, undefined);
  assert.equal(item.craft?.href, "/content?tab=study#creator-post-2001");
  assert.match(item.craft?.excerpt || "", /constraint/);
  db.close();
});
