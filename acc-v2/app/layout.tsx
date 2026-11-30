import type { Metadata, Viewport } from "next";
import { Shell } from "@/components/shell";
import { navCounts } from "@/lib/nav";
import { getProfile } from "@/lib/store";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "ACC",
  description: "Grow on X through real conversations. You press Send.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const profile = getProfile();
  return (
    <html lang="en">
      <body>
        <Shell counts={navCounts()} handle={profile.handle}>
          {children}
        </Shell>
      </body>
    </html>
  );
}
