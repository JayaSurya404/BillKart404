import Link from "next/link";
export default function Privacy() {
  return (
    <main className="wrap block legal">
      <Link href="/">← BillKart</Link>
      <h1>Privacy notice · Local test draft</h1>
      <p>
        Order without a customer account. A browser cookie helps recover your
        receipt. An optional pickup nickname is encrypted and removed after
        collection or expiry by periodic cleanup. Payment and order records are
        separate from visit history.
      </p>
      <h2>Optional saved visits · visits-v1</h2>
      <p>
        Supabase verifies your account through Google or email. Within 24 hours
        of payment, use the original browser to save one QR visit. The shop
        owner sees a shop-specific identifier, visit count, latest visit date,
        offer preference and, if provided, the last two mobile digits. A mobile
        number cannot recover visits. Adding a number and asking for future
        promotions are separate choices. No promotional messages are sent.
      </p>
      <p>
        Each visit expires after 90 days. Your shop profile and encrypted mobile
        expire 90 days after the last save. You can remove them sooner. Consent
        events remain for 90 days. Open review requests stay until resolved and
        for 90 days afterwards. Financial records remain separate. Support and
        grievance contacts and final retention periods await review.
      </p>
      <Link href="/my-privacy">
        Manage visits, consent and privacy requests →
      </Link>
      <section lang="ta" id="ta">
        <h2>தனியுரிமை வரைவு</h2>
        <p>
          கணக்கு இல்லாமல் ஆர்டர் செய்யலாம். கட்டணம் செலுத்திய 24 மணி நேரத்திற்குள் அதே
          உலாவியில் உள்நுழைந்து ஒரு வருகையை விருப்பப்படி சேமிக்கலாம். ஒவ்வொரு வருகையும்
          90 நாட்களில் நீக்கப்படும். கடை உரிமையாளருக்கு வருகை எண்ணிக்கை, கடைசி வருகை,
          விளம்பர விருப்பம் மற்றும் மொபைல் எண்ணின் கடைசி இரண்டு இலக்கங்கள் மட்டுமே கடை சார்ந்த
          அடையாளத்துடன் தெரியும்.
        </p>
        <p>
          கடைசியாகச் சேமித்த 90 நாட்களில் சுயவிவரமும் மறையாக்கப்பட்ட எண்ணும் நீக்கப்படும்.
          முன்னதாகவே நீக்கலாம். விளம்பர அனுமதி தனி. தற்போது செய்தி அனுப்பப்படாது. ஒப்புதல்
          பதிவுகள் 90 நாட்களும் புகார் பதிவுகள் தீர்வுக்குப் பின் 90 நாட்களும் வைக்கப்படும்.
          நிதிப் பதிவுகள் தனியாக இருக்கும்.
        </p>
        <Link href="/my-privacy">தனியுரிமை அமைப்புகள்</Link> ·{" "}
        <Link href="/ta">முகப்பு</Link>
      </section>
    </main>
  );
}
