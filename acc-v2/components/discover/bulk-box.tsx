import Link from "next/link";
import { importPasted } from "@/app/discover/actions";
import { SubmitButton } from "./submit-button";

/** Paste many post links at once. Works without an X API key. */
export function BulkBox({ initial }: { initial: string }) {
  return (
    <form action={importPasted} className="card">
      <div className="row-between">
        <h2 className="card-title">Paste post links</h2>
        <Link href="/discover" className="btn btn-sm btn-ghost">
          Close
        </Link>
      </div>
      <textarea
        className="textarea"
        name="links"
        rows={5}
        defaultValue={initial}
        placeholder={"https://x.com/someone/status/1234567890\nhttps://x.com/another/status/9876543210"}
        aria-label="Post links"
        autoFocus
        data-hotkey="e"
      />
      <div className="row-between">
        <span className="hint">One per line, or separated by commas or spaces. Any other text is ignored.</span>
        <SubmitButton label="Add links" pendingLabel="Reading posts..." className="btn btn-primary" />
      </div>
    </form>
  );
}
