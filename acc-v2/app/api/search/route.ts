import { NextResponse } from "next/server";
import { listPeople } from "@/lib/store";
import { STAGE_LABELS } from "@/lib/types";

export const dynamic = "force-dynamic";

const LIMIT = 8;

export function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim().toLowerCase() ?? "";
  if (!q) return NextResponse.json({ people: [] });

  const people = listPeople()
    .filter((person) => [person.handle, person.name, person.note].some((field) => field.toLowerCase().includes(q)))
    .slice(0, LIMIT)
    .map((person) => ({ id: person.id, handle: person.handle, name: person.name, stage: STAGE_LABELS[person.state.stage] }));

  return NextResponse.json({ people });
}
