import Link from "next/link";
import {
  ArrowRight,
  Languages,
  ScanQrCode,
  Store,
  Utensils,
  Shirt,
  Wrench,
  CirclePlay,
  Ticket,
  Wallet,
  Plus,
  Coffee,
  ShoppingBasket,
  Scissors,
  Check,
} from "lucide-react";
import { Brand } from "./brand";
import "./homepage.css";
import { Shop } from "./shop";
export function Home({ tamil }: { tamil: boolean }) {
  const t = (en: string, ta: string) => (tamil ? ta : en);
  const steps = [
    [
      t("Start a sale", "விற்பனையைத் தொடங்குங்கள்"),
      t(
        "Add products or services at the counter, or let customers scan your QR and place their own order.",
        "பொருட்கள் அல்லது சேவைகளை கவுண்டரில் சேர்க்கலாம். வாடிக்கையாளர்களும் QR மூலம் ஆர்டர் செய்யலாம்.",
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
      t("Issue a receipt", "ரசீது வழங்குங்கள்"),
      t(
        "Print the bill after payment. For orders and services, use tokens to keep the queue moving.",
        "பணம் உறுதியானதும் வாடிக்கையாளருக்கு டோக்கனும் ரசீதும் கிடைக்கும். கடையின் ஆர்டர் வரிசையில் விவரங்கள் தெரியும்.",
      ),
    ],
  ];
  const modes = [
    [
      t("Restaurants & cafés", "உணவகங்கள்"),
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
        "Yes. Staff can take orders at the counter and print a bill.",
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
        "This preview is for testing. Sign in to explore the tools. Live payments are not enabled.",
        "இது முன்னோட்டம். கடைப் பதிவும் பணம் பெறும் வசதியும் இன்னும் தொடங்கவில்லை.",
      ),
    ],
  ];
  return (
    <div className="landing" lang={t("en", "ta")}>
      <header className="wrap">
        <Link href={t("/", "/ta")}>
          <Brand />
        </Link>
        <nav>
          <Link href="#how">{t("How it works", "செயல்முறை")}</Link>
          <Link href="#shops">{t("Businesses", "கடைகள்")}</Link>
          <Link href="#plans">{t("Pricing", "விலை")}</Link>
          <Link href="#faq">{t("FAQs", "கேள்விகள்")}</Link>
        </nav>
        <Link className="lang" href={t("/ta", "/")} lang={t("ta", "en")}>
          <Languages size={19} />
          {t("தமிழ்", "English")}
        </Link>
        <Link className="signin" href={t("/login", "/login?lang=ta")}>
          {t("Sign In", "உள்நுழைக")}
        </Link>
        <Link className="btn small" href={t("/signup", "/signup?lang=ta")}>
          {t("Get Started", "தொடங்குக")}
          <ArrowRight size={17} />
        </Link>
      </header>
      <main>
        <div className="intro">
          <section className="wrap hero">
            <div>
              <div className="tag">
                <span className="flag" aria-hidden="true" />
                {t("Built for Indian businesses", "இந்திய வணிகங்களுக்காக")}
              </div>
              <h1>
                {t("One billing app.", "ஒரே பில்லிங் ஆப்.")}
                <br />
                <em>{t("Every business.", "எல்லா வணிகங்களுக்கும்.")}</em>
              </h1>
              <p>
                {t(
                  "Create bills, take QR orders and track payments in one place. From retail stores and restaurants to salons and service counters.",
                  "கடைகள், உணவகங்கள், சலூன்கள் என எந்த வணிகத்துக்கும் பில், QR ஆர்டர், பணப் பதிவுகள் அனைத்தும் ஒரே இடத்தில்.",
                )}
              </p>
              <div className="heroActions">
                <Link href={t("/signup", "/signup?lang=ta")} className="btn">
                  {t("Get Started", "தொடங்குக")}
                  <ArrowRight size={19} />
                </Link>
                <Link href="#how" className="learn">
                  <CirclePlay size={20} />
                  {t("How it works", "செயல்முறை")}
                </Link>
              </div>
              <div className="note">
                <Check size={17} />
                {t(
                  "Customers can order without an app or account",
                  "வாடிக்கையாளருக்கு ஆப் அல்லது கணக்கு தேவையில்லை",
                )}
              </div>
            </div>
            <Shop />
          </section>
        </div>
        <div className="sectors">
          <div className="wrap">
            {[Store, Utensils, ShoppingBasket, Scissors, Shirt, Wrench].map(
              (Icon, i) => (
                <span key={i}>
                  <Icon aria-hidden size={25} />
                  {
                    (tamil
                      ? [
                          "கடைகள்",
                          "உணவகங்கள்",
                          "மளிகை",
                          "சலூன்கள்",
                          "ஆடைகள்",
                          "சேவைகள்",
                        ]
                      : [
                          "Retail stores",
                          "Restaurants",
                          "Groceries",
                          "Salons",
                          "Fashion",
                          "Services",
                        ])[i]
                  }
                </span>
              ),
            )}
          </div>
        </div>
        <div className="wash">
          <section className="wrap block" id="how">
            <small>{t("How it works", "செயல்முறை")}</small>
            <h2>{t("From order to receipt", "ஆர்டர் முதல் ரசீது வரை")}</h2>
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
          <small>{t("Businesses", "கடை வகைகள்")}</small>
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
                "Preview pricing per business. Paid plans are not live.",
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
        <section id="start" className="wrap begin">
          <div>
            <small>{t("Merchant preview", "வணிகர் முன்னோட்டம்")}</small>
            <h2>{t("Set up your business", "உங்கள் வணிகத்தைத் தொடங்குங்கள்")}</h2>
            <p>
              {t(
                "Sign in with Google or an email link. Open Shops in your account, add your business and create your first test bill.",
                "Google அல்லது மின்னஞ்சல் மூலம் உள்நுழையுங்கள். கணக்கில் கடைகளைத் திறந்து உங்கள் வணிகத்தைச் சேர்த்து முதல் சோதனை பில்லை உருவாக்குங்கள்.",
              )}
            </p>
          </div>
          <Link className="btn" href={t("/signup", "/signup?lang=ta")}>
            {t("Create account", "கணக்கை உருவாக்குக")}
            <ArrowRight size={18} />
          </Link>
        </section>
      </main>
      <footer className="wrap">
        <Brand />
        <span>{t("Product preview", "முன்னோட்டம்")}</span>
        <Link href={t("/login", "/login?lang=ta")} prefetch={false}>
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
