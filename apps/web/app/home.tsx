import Link from "next/link";
import {
  ArrowRight,
  Languages,
  ScanQrCode,
  Store,
  Ticket,
  Wallet,
  Plus,
  Coffee,
  ShoppingBasket,
  Scissors,
  Check,
} from "lucide-react";
import { Brand } from "./brand";
import { Shop } from "./shop";
export function Home({ tamil }: { tamil: boolean }) {
  const t = (en: string, ta: string) => (tamil ? ta : en);
  const steps = [
    [
      t("Scan the shop QR", "QR குறியீட்டை ஸ்கேன் செய்யுங்கள்"),
      t(
        "Customers open your menu on their phone, pick items and add preferences like less sugar or takeaway.",
        "வாடிக்கையாளர்கள் மெனுவில் பொருட்களைத் தேர்வு செய்து, சர்க்கரை குறைவு அல்லது பார்சல் போன்ற விருப்பங்களைச் சேர்க்கலாம்.",
      ),
    ],
    [
      t("Choose how to pay", "பணம் செலுத்தும் முறை"),
      t(
        "Pay by UPI or choose cash at the counter. Cash orders stay unpaid until the cashier confirms collection.",
        "UPI அல்லது கவுண்டரில் ரொக்கம் செலுத்தலாம். காசாளர் பணம் பெற்றதை உறுதி செய்யும் வரை ரொக்க ஆர்டர் நிலுவையில் இருக்கும்.",
      ),
    ],
    [
      t("Collect by token", "டோக்கன் மூலம் பெறுங்கள்"),
      t(
        "Once payment is confirmed, the customer gets a token and receipt. Your team sees the order in the queue.",
        "பணம் உறுதியானதும் வாடிக்கையாளருக்கு டோக்கனும் ரசீதும் கிடைக்கும். கடையின் ஆர்டர் வரிசையில் விவரங்கள் தெரியும்.",
      ),
    ],
  ];
  const modes = [
    [
      t("Tea & tiffin", "டீ மற்றும் டிபன்"),
      t(
        "Track parcel orders, set breakfast hours and call out tokens as dishes are ready.",
        "பார்சல் ஆர்டர்கள், காலை உணவு நேரம் மற்றும் டோக்கன் வரிசையை நிர்வகிக்கலாம்.",
      ),
    ],
    [
      t("Retail & groceries", "மளிகைக் கடை"),
      t(
        "Sell by piece or weight. Confirm the final quantity before collecting payment.",
        "எண்ணிக்கை அல்லது எடைக்கு ஏற்ப விற்கலாம். பணம் பெறும் முன் அளவை உறுதி செய்யலாம்.",
      ),
    ],
    [
      t("Local services", "சேவைகள்"),
      t(
        "List services, assign staff and manage turns for walk-in customers.",
        "சேவைகளைப் பட்டியலிட்டு, பணியாளர்களை ஒதுக்கி, வாடிக்கையாளர் வரிசையை நிர்வகிக்கலாம்.",
      ),
    ],
  ];
  const plans = [
    [
      "Starter",
      "₹0",
      t("QR menu, counter billing and tokens", "QR மெனு, பில் மற்றும் டோக்கன்"),
    ],
    [
      "Growth",
      "₹299",
      t(
        "Starter plus repeat visits and WhatsApp campaign credits",
        "Starter உடன் வருகை விவரங்களும் WhatsApp விளம்பரக் கிரெடிட்களும்",
      ),
    ],
    [
      "Pro",
      "₹699",
      t(
        "Growth plus staff controls and detailed reports",
        "Growth உடன் பணியாளர் நிர்வாகமும் விரிவான அறிக்கைகளும்",
      ),
    ],
  ];
  const questions = [
    [
      t("Can customers order without a phone?", "போன் இல்லாமல் ஆர்டர் செய்யலாமா?"),
      t(
        "Yes. The planned counter flow lets staff enter a spoken order and issue a printed bill.",
        "ஆம். கடை ஊழியர் ஆர்டரைப் பதிவு செய்து பில்லை அச்சிட்டுத் தரலாம்.",
      ),
    ],
    [
      t("Are WhatsApp offers optional?", "WhatsApp சலுகைகள் விருப்பமா?"),
      t(
        "Yes. Offers require separate permission. Customers can decline promotions and still order.",
        "ஆம். சலுகைகளுக்குத் தனி அனுமதி தேவை. விளம்பரங்களை மறுத்தாலும் ஆர்டர் செய்யலாம்.",
      ),
    ],
    [
      t("Can I start taking orders today?", "இன்றே ஆர்டர் பெற முடியுமா?"),
      t(
        "This is a product preview. Merchant registration and payments are not open yet.",
        "இது முன்னோட்டம். கடைப் பதிவும் பணம் பெறும் வசதியும் இன்னும் தொடங்கவில்லை.",
      ),
    ],
  ];
  return (
    <div lang={t("en", "ta")}>
      <header className="wrap">
        <Link href={t("/", "/ta")}>
          <Brand />
        </Link>
        <nav>
          <a href="#how">{t("How it works", "செயல்முறை")}</a>
          <a href="#shops">{t("Shop types", "கடைகள்")}</a>
          <a href="#faq">{t("FAQs", "கேள்விகள்")}</a>
        </nav>
        <Link className="lang" href={t("/ta", "/")} lang={t("ta", "en")}>
          <Languages size={19} />
          {t("தமிழ்", "English")}
        </Link>
        <a className="btn small" href="#plans">
          {t("View plans", "திட்டங்கள்")}
          <ArrowRight size={18} />
        </a>
      </header>
      <main>
        <section className="wrap hero">
          <div>
            <div className="tag">
              <Store size={17} />
              {t("For local shops in India", "இந்தியக் கடைகளுக்காக")}
            </div>
            <h1>
              {t("One QR for a", "ஒரே QR.")}
              <br />
              <em>{t("faster counter.", "விரைவான சேவை.")}</em>
            </h1>
            <p>
              {t(
                "Take orders, accept UPI or cash, and manage tokens from one counter. Customers scan and order right on their phones.",
                "ஆர்டர், UPI அல்லது ரொக்கப் பணம், டோக்கன் வரிசை அனைத்தையும் ஒரே இடத்தில் நிர்வகிக்கலாம்.",
              )}
            </p>
            <a href="#how" className="btn">
              {t("See how it works", "எப்படி வேலை செய்யும்?")}
              <ArrowRight size={21} />
            </a>
            <div className="note">
              <Check size={17} />
              {t(
                "No customer app or login required",
                "வாடிக்கையாளருக்கு ஆப் அல்லது லாகின் தேவையில்லை",
              )}
            </div>
          </div>
          <Shop tamil={tamil} />
        </section>
        <div className="wash">
          <section className="wrap block" id="how">
            <small>{t("How it works", "செயல்முறை")}</small>
            <h2>{t("From scan to pickup", "ஸ்கேன் முதல் பொருள் பெறும் வரை")}</h2>
            <div className="grid">
              {steps.map(([title, body], i) => {
                const Icon = [ScanQrCode, Wallet, Ticket][i];
                return (
                  <article key={title}>
                    <Icon size={32} />
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
        <section className="wrap block" id="shops">
          <small>{t("Shop types", "கடை வகைகள்")}</small>
          <h2>{t("How do you serve customers?", "உங்கள் கடை எந்த வகை?")}</h2>
          <div className="grid">
            {modes.map(([title, body], i) => {
              const Icon = [Coffee, ShoppingBasket, Scissors][i];
              return (
                <article key={title}>
                  <Icon size={32} />
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              );
            })}
          </div>
        </section>
        <div className="wash">
          <section className="wrap block" id="plans">
            <small>{t("Plan preview", "திட்ட முன்னோட்டம்")}</small>
            <h2>{t("Proposed monthly plans", "மாதாந்திரத் திட்டங்கள்")}</h2>
            <p>
              {t(
                "Indicative prices per shop. Registration opens later.",
                "ஒரு கடைக்கான மதிப்பீடு. பதிவு பின்னர் தொடங்கும்.",
              )}
            </p>
            <div className="grid">
              {plans.map(([title, price, body]) => (
                <article key={title}>
                  <h3>{title}</h3>
                  <strong>{price}</strong>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
        <section id="faq" className="wrap block">
          <h2>{t("Common questions", "பொதுவான கேள்விகள்")}</h2>
          {questions.map(([q, a]) => (
            <details key={q}>
              <summary>
                {q}
                <Plus />
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      </main>
      <footer className="wrap">
        <Brand />
        <span>{t("Product preview", "முன்னோட்டம்")}</span>
        <Link href="/login" prefetch={false}>
          {t("Merchant sign-in", "கடை உரிமையாளர் உள்நுழைவு")}
        </Link>
        <Link href={t("/privacy", "/privacy#ta")}>
          {t("Privacy", "தனியுரிமை")}
        </Link>
        <Link href={t("/terms", "/terms#ta")}>{t("Terms", "விதிமுறைகள்")}</Link>
      </footer>
    </div>
  );
}
