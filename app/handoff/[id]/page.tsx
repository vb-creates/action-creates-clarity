import { notFound } from "next/navigation";
import { finishHandoffAction } from "@/app/handoff/actions";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { getHandoff } from "@/lib/handoff";

export const metadata = { title: "Your turn" };

export default async function HandoffPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id: raw } = await params;
  const query = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const handoff = getHandoff(getDb(), id);
  if (!handoff) notFound();
  const external = handoff.openUrl.startsWith("http");

  return (
    <section className="handoff">
      <p className="kicker">Your turn</p>
      <h1>{handoff.instruction}</h1>
      <Flash error={query.error || (handoff.note && handoff.status === "pending" ? handoff.note : undefined)} />
      {handoff.status === "done" ? (
        <a className="btn primary" href={handoff.resumePath}>Continue</a>
      ) : (
        <div className="handoff-actions">
          <a className="btn primary" href={handoff.openUrl} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
            {handoff.buttonLabel}
          </a>
          <form action={finishHandoffAction}>
            <input type="hidden" name="id" value={handoff.id} />
            <button className="btn" type="submit">I'm done</button>
          </form>
        </div>
      )}
    </section>
  );
}
