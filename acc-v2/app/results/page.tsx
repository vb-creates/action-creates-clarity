import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Results moved to Insights; old links still work. */
export default function ResultsPage() {
  redirect("/insights");
}
