import Link from "next/link";
export default function Privacy() {
  return (
    <main className="wrap block legal">
      <Link href="/">← BillKart</Link>
      <h1>Privacy policy draft</h1>
      <p>
        Merchant testing uses Supabase Auth, Google or email and session
        cookies. BillKart checks your email and account ID to verify access. No
        payment or marketing forms are active. The server may process request
        information such as IP address and browser type to deliver pages and
        diagnose errors. Fonts and illustrations are served locally.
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
          கடை உள்நுழைவுக்கு Supabase, Google அல்லது மின்னஞ்சல் பயன்படுத்தப்படும். அணுகலைச்
          சரிபார்க்க மின்னஞ்சல், கணக்கு அடையாளம் மற்றும் குக்கீகள் பயன்படும். பணம் செலுத்துதல்
          அல்லது விளம்பரப் படிவங்கள் இல்லை. பக்கங்களைக் காட்டவும் பிழைகளைக் கண்டறியவும் IP
          முகவரி, உலாவி வகை போன்ற தகவல்கள் பயன்படுத்தப்படலாம். விளம்பரங்களுக்கு தனி அனுமதி
          தேவைப்படும். சேவை தொடங்கும் முன் முழு விவரங்களையும் வெளியிடுவோம்.
        </p>
        <Link href="/ta">← முகப்பு</Link>
      </section>
    </main>
  );
}
