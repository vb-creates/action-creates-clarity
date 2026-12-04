import { GoRedirect } from "@/components/go-redirect";
import { safeGoUrl } from "@/lib/queues";

export const metadata = { title: "Opening" };

export default async function GoPage({
  searchParams,
}: {
  searchParams: Promise<{ u?: string }>;
}) {
  const params = await searchParams;
  const url = safeGoUrl(typeof params.u === "string" ? params.u : "");
  return <GoRedirect url={url} />;
}
