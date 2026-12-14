"use client";
export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <main className="center">
      <h1>Page unavailable</h1>
      <button className="btn" onClick={retry}>
        Retry / மீண்டும் முயல்க
      </button>
    </main>
  );
}
