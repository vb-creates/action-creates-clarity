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
  const db = getDb();
  bootPeopleFeed(db);
  await openDailyBatch(db, process.env, fetch);
  await refreshNotionNotes(db, process.env, fetch);
  const direction = getDirection(db);
  return (
    <html lang="en">
      <body>
        <Shell unified={process.env.ACC_UNIFIED_SHELL === "1"} ai={aiConfigured()} name={direction.name} handle={getSetting(db, "x_username")}>
          {children}
        </Shell>
      </body>
    </html>
  );
}
