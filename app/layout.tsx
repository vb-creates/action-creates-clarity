import type { Metadata } from "next";
import "@fontsource/fraunces/600.css";
import "@fontsource/source-sans-3/400.css";
import "@fontsource/source-sans-3/600.css";
import { Sidebar } from "@/components/sidebar";
import { aiConfigured, xConfigured } from "@/lib/env";
import "./globals.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: { default: "ACC — Action Creates Clarity", template: "%s · ACC" },
  description: "Find conversations on X, reply in your own voice, and remember people until they become customers.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const ai = aiConfigured();
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <Sidebar ai={ai} x={xConfigured()} />
          <main className="main">
            <div className="wrap">
              {ai ? null : (
                <p className="banner">
                  Manual mode. Add an AI key to draft replies, DMs, and posts. You can still run the whole loop by hand.
                </p>
              )}
              {children}
            </div>
          </main>
        </div>
      </body>
    </html>
  );
}
