import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";

// Reuse the Journal/Study harness and its disposable database, Chrome and mock writer.
export async function verifyNavigation({root, js, click, until, resize, navigate}) {
  const db = new DatabaseSync(path.join(root, "test.sqlite"));
  try {
    const saved = db.prepare("SELECT id FROM study_drafts WHERE body = 'Saved outline'").get();
    assert.ok(saved);
    for (let i = 0; i < 10; i++) {
      db.prepare("INSERT INTO study_drafts(link, material_key, material, body, revision) SELECT link, ?, material, ?, 1 FROM study_drafts WHERE id = ?")
        .run("history-fixture-" + i, "History fixture " + i, saved.id);
    }
    db.prepare("INSERT INTO content_sends(text, sent_at, status, post_id, url) VALUES (?, ?, 'confirmed', '123', ?)").run(
      "Published fixture", new Date().toISOString(), "https://x.com/VaibhavCreates/status/123");
    await navigate("/");
    await until(() => js('location.pathname === "/onboarding"'), "new profile onboarding");
    db.exec("INSERT INTO direction(id,completed) VALUES(1,1) ON CONFLICT(id) DO UPDATE SET completed=1, reopened=0");
    await navigate("/");
    const heading = value => until(() => js(`document.querySelector("h1")?.textContent === ${JSON.stringify(value)}`), value);
    await heading("Journal");
    assert.deepEqual(await js('[...document.querySelectorAll("nav[aria-label=Primary] a")].map(a=>a.textContent)'), ["Content","People"]);
    assert.deepEqual(await js('[...document.querySelectorAll("nav[aria-label=Content] a")].map(a=>a.textContent)'), ["Journal","Study","Write","History"]);
    const fits = () => js('document.documentElement.scrollWidth <= innerWidth && document.querySelector(".sidebar").getBoundingClientRect().bottom <= document.querySelector("main").getBoundingClientRect().top + 1');
    for (const width of [768, 360]) {
      await resize(width);
      await until(fits, "Journal fits at " + width);
    }
    await click("History"); await heading("History");
    assert.ok(await fits());
    const ids = () => js('[...document.querySelectorAll(".draft-history li a")].map(a=>a.href)');
    assert.equal((await ids()).length,8);
    await click("Next");
    await until(() => js('location.search.includes("page=2")'), "older outlines");
    await until(async () => (await ids()).some(url => new URL(url).searchParams.get("outline") === String(saved.id)), "saved outline on page two");
    await js('document.querySelector("input[name=q]").value="Saved outline"; document.querySelector("form[role=search]").requestSubmit()');
    await until(async () => (await ids()).length === 1, "single matching draft");
    assert.equal(new URL((await ids())[0]).searchParams.get("outline"), String(saved.id));
    assert.ok(await js('!!document.querySelector(\'a[href="https://x.com/VaibhavCreates/status/123"]\')'));
    await js('document.querySelector(".draft-history li a").click()');
    await until(() => js('document.querySelector("textarea[name=draft]")?.value === "Saved outline"'), "reopened saved writing");
    await until(fits, "saved editor fits");
    await click("People"); await heading("People"); await until(fits, "People fits");
    await js('document.querySelector(\'a[href="/people?queue=waiting"]\').click()');
    await until(() => js('!!document.querySelector(\'a[href="/people?queue=waiting"][aria-current=page]\')'), "People queue switch");
    await click("All people");
    await until(() => js('location.pathname === "/people/all"'), "contact directory");
    await js('document.querySelector(\'a[aria-label=Settings]\').click()');
    await heading("Settings");
    for (const [route, title] of [["share","History"], ["measure","History"], ["home","Content"], ["weekly","Weekly learning"], ["repurpose","Repurpose"]]) {
      await navigate("/content?tab=" + route);
      await heading(title);
    }
    await navigate("/?cadence=day1");
    await until(() => js('location.pathname === "/today" && location.search === "?cadence=day1"'), "legacy Today filter");
    console.log("PASS: onboarding, Content landing, narrow Journal/Write/History/People, draft pagination/search/reopening, published link, People queues, directory and Settings.");
  } finally { db.close(); }
}
