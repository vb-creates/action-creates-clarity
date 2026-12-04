import { headers } from "next/headers";
import { after } from "next/server";
import { readWorkspace, workspaceCounts } from "@/lib/people-workspace/store";
import "../acc-v2/app/tokens.css";
import "./people-workspace.css";
import type { Metadata } from "next";
import "@fontsource/fraunces/500.css";
import "@fontsource/fraunces/600.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import { Shell } from "@/components/shell";
import { getDb } from "@/lib/db";
import { aiConfigured } from "@/lib/env";
import { getDirection } from "@/lib/onboarding";
import { getSetting } from "@/lib/sql";
import { refreshNotionNotes } from "@/lib/knowledge";
import { openDailyBatch } from "@/lib/network5";
import { bootPeopleFeed } from "@/lib/sync-feed";
import "./globals.css";
import "./unified-shell.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: { default: "ACC — Action Creates Clarity", template: "%s · ACC" },
  description: "Find conversations on X, reply in your own voice, and remember people until they become customers.",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const unified = process.env.ACC_UNIFIED_SHELL === "1";
  if (unified && (await headers()).get("x-acc-people-readonly") === "1") {
    const data = readWorkspace(db => ({counts:workspaceCounts(db),name:String(db.prepare("SELECT name FROM direction WHERE id=1").get()?.name||""),handle:getSetting(db,"x_username")}));
    return <html lang="en" data-acc-theme={unified ? "dark" : undefined}><body><Shell unified={true} ai={false} name={data.name} handle={data.handle} counts={data.counts}>{children}</Shell></body></html>;
  }
  const db = getDb();
  bootPeopleFeed(db);
  if (!unified) await openDailyBatch(db, process.env, fetch);
  after(async () => { await refreshNotionNotes(db, process.env, fetch); });
  const direction = getDirection(db);
  return (
    <html lang="en" data-acc-theme={unified ? "dark" : undefined}>
      <body>
        <Shell unified={unified} ai={aiConfigured()} name={direction.name} handle={getSetting(db, "x_username")}>
          {children}
        </Shell>
      </body>
    </html>
  );
}
