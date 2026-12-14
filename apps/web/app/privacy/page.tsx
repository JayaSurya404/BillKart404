import Link from "next/link";
export default function Privacy() {
  return (
    <main className="wrap block legal">
      <Link href="/">← BillKart</Link>
      <h1>Privacy policy draft</h1>
      <p>
        This preview has no signup, payment or marketing forms. The server may
        process request information such as IP address and browser type to
        deliver pages and diagnose errors. Fonts and illustrations are served
        locally.
      </p>
      <p>
        Before accepting orders we will publish how each shop and BillKart use
        customer details, handle retention and deletion requests, and receive
        privacy questions. Promotional messages will require separate
        permission.
      </p>
      <section lang="ta" id="ta">
        <h2>தனியுரிமை வரைவு</h2>
        <p>
          இந்த முன்னோட்டத்தில் பதிவு, பணம் செலுத்துதல் அல்லது விளம்பரப் படிவங்கள் இல்லை.
          பக்கங்களைக் காட்டவும் பிழைகளைக் கண்டறியவும் IP முகவரி, உலாவி வகை போன்ற தகவல்கள்
          பயன்படுத்தப்படலாம். விளம்பரங்களுக்கு தனி அனுமதி தேவைப்படும். சேவை தொடங்கும் முன்
          முழு விவரங்களையும் வெளியிடுவோம்.
        </p>
        <Link href="/ta">← முகப்பு</Link>
      </section>
    </main>
  );
}
