import { localDay } from "@/lib/dates";
import { exportAll } from "@/lib/store";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(JSON.stringify(exportAll(), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="acc-export-${localDay()}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
