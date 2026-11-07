import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <h1>That page is gone</h1>
      <p className="lede">The conversation or person is not in this database.</p>
      <p><Link href="/">Back to Today</Link></p>
    </>
  );
}
