import Link from "next/link";
import {
  ArrowRight,
  Languages,
  Mail,
  CircleAlert,
  CircleCheck,
  Check,
} from "lucide-react";
import { Brand } from "../brand";
import { Shop } from "../shop";
import "./access.css";

type Query = { status?: string; lang?: string };
export type AccessProps = { searchParams: Promise<Query> };

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.75h3.56c2.08-1.92 3.28-4.74 3.28-8.08Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.67l-3.56-2.75c-.99.66-2.25 1.05-3.72 1.05-2.86 0-5.29-1.93-6.16-4.53H2.17v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.17a11 11 0 0 0 0 9.88Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.37c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.57 10.57 0 0 0 12 1a11 11 0 0 0-9.83 6.06L5.84 9.9C6.71 7.3 9.14 5.37 12 5.37Z"
      />
    </svg>
  );
}

export function Access({ signup, query }: { signup: boolean; query: Query }) {
  const ta = query.lang === "ta";
  const t = (en: string, tamil: string) => (ta ? tamil : en);
  const messages: Record<string, string> = {
    "signed-out": t(
      "You’ve signed out on this device.",
      "இந்தச் சாதனத்தில் இருந்து வெளியேறிவிட்டீர்கள்.",
    ),
    failed: t(
      "We couldn’t complete your request. Try again or use another method.",
      "முயற்சி தோல்வியடைந்தது. மீண்டும் முயலவும் அல்லது வேறு முறையைப் பயன்படுத்தவும்.",
    ),
    unavailable: t(
      "Account access is temporarily unavailable. Please try again later.",
      "தற்போது உள்நுழைய முடியவில்லை. பின்னர் மீண்டும் முயலவும்.",
    ),
    sent: t(
      "Check your inbox. Open the link in this browser to continue.",
      "உங்கள் மின்னஞ்சலில் உள்ள இணைப்பை இதே உலாவியில் திறக்கவும்.",
    ),
  };
  const status =
    typeof query.status === "string" && Object.hasOwn(messages, query.status)
      ? query.status
      : "";
  const error = status === "failed" || status === "unavailable";
  const path = signup ? "/signup" : "/login";
  const params = new URLSearchParams();
  if (signup) params.set("flow", "signup");
  if (ta) params.set("lang", "ta");
  const suffix = params.size ? "?" + params.toString() : "";
  const home = ta ? "/ta" : "/";
  const locale = ta ? "?lang=ta" : "";
  return (
    <main className="access" lang={ta ? "ta" : "en"}>
      <div className="accessBar">
        <Link href={home} aria-label={t("BillKart home", "BillKart முகப்பு")}>
          <Brand />
        </Link>
        <Link
          className="accessLanguage"
          lang={ta ? "en" : "ta"}
          href={
            path +
            (ta ? "?lang=en" : "?lang=ta") +
            (status ? "&status=" + status : "")
          }
        >
          <Languages size={18} aria-hidden />
          {t("தமிழ்", "English")}
        </Link>
      </div>
      <div className="accessIntro">
        <Shop />
        <div className="accessPitch">
          {signup
            ? t("From your first bill", "முதல் பில் முதல்")
            : t("Your business,", "உங்கள் வணிகம்,")}
          <br />
          <span>
            {signup
              ? t("to your next sale.", "அடுத்த விற்பனை வரை.")
              : t("all in one place.", "ஒரே இடத்தில்.")}
          </span>
        </div>
        <div className="benefits">
          {[
            t("Billing", "பில்லிங்"),
            t("QR orders", "QR ஆர்டர்கள்"),
            t("Payments", "பணம்"),
          ].map((text) => (
            <span key={text}>
              <Check size={17} aria-hidden />
              {text}
            </span>
          ))}
        </div>
      </div>
      <div className="accessPanel">
        <div className="accessForm">
          <h1>
            {signup
              ? t("Create your account", "கணக்கை உருவாக்குங்கள்")
              : t("Welcome back", "மீண்டும் வரவேற்கிறோம்")}
          </h1>
          <p>
            {signup
              ? t(
                  "Get started with BillKart using Google or your email.",
                  "Google அல்லது மின்னஞ்சல் மூலம் BillKart கணக்கைத் தொடங்குங்கள்.",
                )
              : t(
                  "Sign in to manage your business on BillKart.",
                  "உங்கள் வணிகத்தை நிர்வகிக்க BillKart இல் உள்நுழையுங்கள்.",
                )}
          </p>
          {status && (
            <div
              className={error ? "notice bad" : "notice"}
              role={error ? "alert" : "status"}
            >
              {error ? (
                <CircleAlert size={19} aria-hidden />
              ) : (
                <CircleCheck size={19} aria-hidden />
              )}
              {messages[status]}
            </div>
          )}
          <form action={"/auth/google" + suffix} method="post">
            <button type="submit" className="googleAction">
              <GoogleMark />
              {signup
                ? t("Sign up with Google", "Google மூலம் பதிவு செய்யுங்கள்")
                : t("Continue with Google", "Google மூலம் தொடருங்கள்")}
            </button>
          </form>
          <div className="accessDivider">{t("or", "அல்லது")}</div>
          <form action={"/auth/email" + suffix} method="post">
            <label htmlFor="email">
              {t("Email address", "மின்னஞ்சல் முகவரி")}
            </label>
            <div className="accessInput">
              <Mail aria-hidden size={20} />
              <input
                type="email"
                id="email"
                name="email"
                autoComplete="email"
                required
                maxLength={254}
                placeholder="you@example.com"
                aria-describedby="emailHint"
              />
            </div>
            <p id="emailHint">
              {t(
                "We’ll email you a secure link. No password needed.",
                "மின்னஞ்சலில் பாதுகாப்பான இணைப்பை அனுப்புவோம். கடவுச்சொல் தேவையில்லை.",
              )}
            </p>
            <button className="emailAction" type="submit">
              {signup
                ? t("Send sign-up link", "பதிவு இணைப்பை அனுப்புக")
                : t("Send sign-in link", "உள்நுழைவு இணைப்பை அனுப்புக")}{" "}
              <ArrowRight size={19} aria-hidden />
            </button>
          </form>
          <p className="accessSwitch">
            {signup
              ? t("Already have an account?", "ஏற்கனவே கணக்கு உள்ளதா?")
              : t("New to BillKart?", "BillKart க்கு புதியவரா?")}{" "}
            <Link href={(signup ? "/login" : "/signup") + locale}>
              {signup ? t("Sign in", "உள்நுழைக") : t("Sign up", "பதிவு செய்க")}
            </Link>
          </p>
        </div>
        <div className="accessLegal">
          <Link href={home}>{t("Home", "முகப்பு")}</Link>
          <Link href={ta ? "/privacy#ta" : "/privacy"}>
            {t("Privacy", "தனியுரிமை")}
          </Link>
          <Link href={ta ? "/terms#ta" : "/terms"}>
            {t("Terms", "விதிமுறைகள்")}
          </Link>
        </div>
      </div>
    </main>
  );
}
