import Link from "next/link";
export default function Terms() {
  return (
    <main className="wrap block legal">
      <Link href="/">← BillKart</Link>
      <h1>Terms of use draft</h1>
      <p>
        This site previews a product in development. Features and proposed
        prices may change. You cannot place orders, send payments or purchase
        subscriptions here. The illustrated QR is decorative.
      </p>
      <p>
        Merchant agreements, fees, refund procedures and support contacts will
        be published before enrolment.
      </p>
      <section lang="ta" id="ta">
        <h2>பயன்பாட்டு விதிகள் வரைவு</h2>
        <p>
          இது முன்னோட்டம். வசதிகளும் விலைகளும் மாறலாம். இங்கு ஆர்டர் செய்யவோ, பணம்
          செலுத்தவோ, சந்தா வாங்கவோ முடியாது. படத்தில் உள்ள QR அலங்காரத்திற்காக மட்டுமே.
          பதிவு தொடங்கும் முன் கடை ஒப்பந்தம், கட்டணம், பணத்தைத் திரும்பப் பெறும் முறை மற்றும்
          தொடர்பு விவரங்கள் வெளியிடப்படும்.
        </p>
        <Link href="/ta">← முகப்பு</Link>
      </section>
    </main>
  );
}
