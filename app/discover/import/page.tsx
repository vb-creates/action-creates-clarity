import Link from "next/link";
import { addManualAction } from "@/app/actions";

export const metadata = { title: "Import a post" };

export default function ImportPage() {
  return (
    <>
      <p><Link className="back" href="/discover">← Discover</Link></p>
      <h1>Import a post</h1>
      <form action={addManualAction} className="card stack">
        <label className="field"><span>Post URL</span><input name="url" type="url" required placeholder="https://x.com/name/status/123" /></label>
        <label className="field"><span>Name</span><input name="name" /></label>
        <label className="field"><span>Handle</span><input name="handle" /></label>
        <label className="field"><span>Post text</span><textarea name="text" rows={5} required /></label>
        <button className="btn primary" type="submit">Add</button>
      </form>
    </>
  );
}
