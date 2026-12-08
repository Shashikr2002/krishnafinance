# Integrations: kya chahiye, kaise chalu karein

Sab integrations **default OFF** hain. Har ek ko chalu karne ke liye Vercel project ke
*Settings > Environment Variables* mein (Secret) values daalni hain. Koi value code ya git mein nahi jaati.
Lead hamesha pehle DB (admin panel) mein save hoti hai; uske baad background mein ye integrations chalti hain.
Kisi integration ke fail hone par bhi lead kabhi nahi khoti; admin mein lead kholkar "दोबारा सिंक करें" se retry hota hai.

Bahar sirf enquiry fields jaate hain: naam, mobile, shehar, rajya, amount range, uddeshya/pad, sandesh.
Kabhi Aadhaar, PAN, bank detail ya document nahi.

## 1. Google Sheet (Apps Script ki zaroorat nahi)

**Tarika:** Google Cloud *service account* + official Google Sheets API. Admin panel > सेटिंग्स mein sheet ka link
paste karo, bas. Har nayi lead DB + Sheet dono mein ek saath (kuch second mein) aati hai. Retry par duplicate row nahi banti.

Ek baar ka setup (agency kare, ~10 min, free):
1. console.cloud.google.com par ek project banayein (jaise `skfs-website`), **Google Sheets API** enable karein.
2. IAM & Admin > Service Accounts > Create (naam `skfs-leads`). Role ki zaroorat nahi.
3. Us account ki Keys > Add key > JSON. File se do values env mein daalein:
   - `GOOGLE_SA_EMAIL` = `client_email`
   - `GOOGLE_SA_PRIVATE_KEY` = `private_key` (poora, `-----BEGIN PRIVATE KEY-----` samet; `\n` wala roop bhi chalta hai)
4. JSON file kahin save na rakhein (password manager mein rakhein), chat/email mein na bhejein.

Client/owner ka kaam (har sheet ke liye 1 minute):
1. Google Sheet banayein, **Share** > upar wala service account email > **Editor**.
2. Admin > सेटिंग्स > link paste > सेव करें > कनेक्शन जाँचें.
   (Chaho to link env `GOOGLE_SHEET_URL` mein bhi daal sakte ho; admin wala link pehle maana jayega.)

Pehli tab (sheet ka pehla tab) mein rows judti hain; khaali sheet par header row apne aap banti hai.
Data `RAW` mode mein jaata hai, isliye `=` se shuru hone wala text formula nahi banta.

**Bina kisi Google setup ka doosra tarika (IMPORTDATA):** env `SHEET_FEED_KEY` (24+ random akshar) set karo, phir kisi bhi sheet ke A1 mein:
`=IMPORTDATA("https://www.skfscorporate.com/api/sheet-feed.csv?key=<SHEET_FEED_KEY>")`
Google ise lagbhag har ghante refresh karta hai (real-time nahi). Link secret hai: leak ho to key badal do.

Local test: `node dev.mjs --mock-sheet` ek nakli Google Sheets API chalata hai jo rows `data/mock-sheet.csv` mein likhta hai.

## 2. WhatsApp auto-reply (official Meta WhatsApp Cloud API)

Kya hota hai: website se aayi **loan** enquiry (consent ke saath) par customer ko approved template message jaata hai.
Job applicants aur admin se jodi lead ko auto message nahi jaata.

Client se chahiye:
- Meta Business Manager account + **business verification** (GST/registration document, website live, domain verify).
- WhatsApp Business Account + ek naya number (jo abhi WhatsApp app par chal raha ho, wo seedha use nahi hoga; migrate karna padta hai).
- **Template approval** (category *Utility*), Hindi (`hi`). Suggested template `enquiry_received`:
  `नमस्ते {{1}}, Shri Krishna Financial Service में आपकी पूछताछ (क्रमांक {{2}}) मिल गई है। हमारी टीम जल्द कॉल करेगी। कृपया किसी को OTP या कोई भुगतान न दें।`
- Permanent System User access token.

Env: `WHATSAPP_ENABLED=true`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE=enquiry_received`,
`WHATSAPP_TEMPLATE_LANG=hi` (optional), `WHATSAPP_API_VERSION` (default `v21.0`).

Kharcha: Meta per-message charge leta hai (India mein Utility template ka rate Meta ki official pricing page par dekhein:
developers.facebook.com/docs/whatsapp/pricing). Hum koi rate assume nahi kar rahe.
Rule: sirf opt-in users ko, promotional message is template se nahi.

## 3. Auto call (Exotel "connect two numbers")

Kya hota hai: nayi loan enquiry aate hi Exotel pehle office agent ka phone bajata hai, agent uthaye to customer se jod deta hai.

Client se chahiye: Exotel account (KYC), ek ExoPhone (virtual number), agent ka mobile.
India mein calling ke liye **TRAI DLT / telemarketing rules**: Exotel KYC ke time business details aur use-case (transactional/service call) register karta hai.
Customer ne form par call ki consent di hai; phir bhi sirf business hours mein chalana better hai (abhi time-window code mein nahi hai; zaroorat ho to bolein).

Env: `VOICE_ENABLED=true`, `EXOTEL_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_CALLER_ID` (ExoPhone),
`EXOTEL_AGENT_NUMBER`, `EXOTEL_SUBDOMAIN` (default `api.exotel.com`; Mumbai cluster ho to `api.in.exotel.com`).
Kharcha: Exotel plan + per-minute (Exotel ki pricing page se confirm karein). Knowlarity/MyOperator jaise providers ke liye `server/integrations.js` ka `startCall` badalna hoga.

## 4. Email suchna office ko (Resend)

Kya hota hai: har nayi lead ki details office email par.
Client se chahiye: `skfscorporate.com` domain ka DNS access (owner OK ke baad hi), Resend account (free tier chhote volume ke liye kaafi; limit resend.com/pricing par dekhein).
DNS records (Resend dashboard deta hai): **SPF** (TXT, `include:amazonses.com` jaisa jo Resend bataye), **DKIM** (TXT/CNAME), aur **DMARC** (`v=DMARC1; p=none; rua=mailto:...` se shuru).
Zoho Mail pehle se ho to bhi chalega: Zoho ka SPF aur Resend ka SPF ek hi TXT record mein milana hai (do alag SPF records galat hain).

Env: `EMAIL_ENABLED=true`, `RESEND_API_KEY`, `EMAIL_FROM` (jaise `SKFS Leads <leads@skfscorporate.com>`), `EMAIL_TO` (comma se kai email).

## 5. Captcha (Cloudflare Turnstile): abhi website ke forms par NAHI

`TURNSTILE_SECRET` sirf `/api/lead` ko bachata hai, jise website ke forms use nahi karte. Loan, job aur contact form
(`/api/loan`, `/api/job`, `/api/enquiry`) par captcha juda hua nahi hai; unpar sirf honeypot aur rate limit hai.
Ads se pehle captcha chahiye to forms mein widget aur server check dono jodne honge (developer ka kaam).

## Status kahan dikhe
Admin > सेटिंग्स mein har integration chalu/band dikhta hai; har lead ke detail mein "ऑटो सिंक" ka result (जुड़ गया / नहीं जुड़ा / बंद).
