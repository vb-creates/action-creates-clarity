import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { needsOnboarding } from "@/lib/onboarding";

export default async function LandingPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (needsOnboarding(getDb())) redirect("/onboarding");
  const params = await searchParams;
  const legacy = new URLSearchParams();
  for (const key of ["cadence", "more", "saved", "error", "speak"]) {
    if (typeof params[key] === "string") legacy.set(key, params[key]);
  }
  redirect(legacy.size ? `/today?${legacy}` : "/content");
}
