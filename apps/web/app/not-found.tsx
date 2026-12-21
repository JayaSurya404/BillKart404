import Link from "next/link";
export default function Missing() {
  return (
    <main className="center missing">
      <article>
        <strong>BillKart · 404</strong>
        <h1>Page not found</h1>
        <p>Check the address or scan the shop’s latest QR code.</p>
        <Link className="btn" href="/">
          BillKart home
        </Link>
        <Link href="/ta" lang="ta">
          முகப்பு
        </Link>
      </article>
    </main>
  );
}
