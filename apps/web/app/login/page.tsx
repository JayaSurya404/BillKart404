import Link from "next/link";
import { Brand } from "../brand";
const messages: Record<string, string> = {
  "signed-out": "Signed out on this device.",
  failed: "Sign-in could not be completed. Please try again.",
  unavailable: "Sign-in is unavailable. Check the local configuration.",
  sent: "Check your inbox. Open the sign-in link in this browser.",
};
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  return (
    <main className="center">
      <article className="auth">
        <Link href="/">
          <Brand />
        </Link>
        <h1>Merchant sign-in</h1>
        <p>Development access · கடை உரிமையாளர்</p>
        {status && Object.hasOwn(messages, status) && (
          <p role="status">{messages[status]}</p>
        )}
        <form action="/auth/google" method="post">
          <button className="btn">Continue with Google</button>
        </form>
        <form action="/auth/email" method="post">
          <label htmlFor="email">Email address</label>
          <input
            type="email"
            name="email"
            id="email"
            autoComplete="email"
            maxLength={254}
            required
          />
          <button className="btn secondary">Email a sign-in link</button>
        </form>
        <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
      </article>
    </main>
  );
}
