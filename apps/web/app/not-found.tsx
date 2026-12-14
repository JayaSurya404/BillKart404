import Link from "next/link";
export default function Missing() {
  return (
    <main className="center">
      <h1>Page not found</h1>
      <Link className="btn" href="/">
        BillKart home
      </Link>
      <Link href="/ta" lang="ta">
        முகப்பு
      </Link>
    </main>
  );
}
