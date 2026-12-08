# Shri Krishna Financial Service website (sirf enquiry site)

Alag project: kisi aur client (Utkarsh ya koi bhi) ka code, database, key ya data yahan nahi aata, aur na yahan se wahan jaata hai.

Owner ka faisla: **sirf poochhtaach (enquiry) site**. Koi payment, application fee, processing fee, UPI/QR nahi.
Koi Aadhaar/PAN/bank detail/selfie/document upload nahi (loan ya job, dono form mein).

## Local preview
```
node dev.mjs                 # http://localhost:5190   admin: /admin/
node dev.mjs --mock-sheet    # + nakli Google Sheet (rows -> data/mock-sheet.csv)
node test.mjs                # API + integrations tests (network mocked)
```
Local mein DEMO data `data/` mein jata hai (git mein nahi). Admin password `.env` mein hai (pehli baar apne aap banta hai).
Demo login button ke liye: `ADMIN_DEMO=true node dev.mjs` (admin par "डेमो देखें", sirf naqli leads, koi badlav save nahi).

## Kya hai
- `public/` Hindi website (home, privacy, terms, 404), admin panel (`/admin/`, Hindi), icons, OG image, sitemap, robots
- `server/api.js` leads API (Vercel `api/handler.js` aur local `dev.mjs`, dono par yahi code)
- `vercel.json` Vercel config: `public/` static, `/api/*` function, security headers, region Mumbai (`bom1`)
- `docs/VERCEL.md` Vercel + Supabase free limits aur deploy steps
- `server/google-sheets.js` Google Sheets API (service account, Apps Script nahi)
- `server/integrations.js` Sheet + WhatsApp Cloud API + Exotel call + Resend email (sab default OFF)
- `supabase/schema.sql` live database tables (`leads`, `settings`), RLS on
- `docs/INTEGRATIONS.md` har integration ke liye client se kya chahiye, kharcha, env names

## Form
Loan: naam, mobile, shehar, rajya, loan amount range, uddeshya, sandesh (optional), consent.
Job: pad, naam, mobile, shehar, rajya, anubhav, email (optional), consent.

## Live karne se pehle (owner OK ke baad hi)
1. Client se: lender bank/NBFC ka naam + RBI registration (aur unke saath DSA/agreement), company registration no., GSTIN,
   office address + timing, grievance officer ka naam. Site par `[...]` peeli jagah inse bharni hai.
2. Client content approve kare (home, terms, privacy, FAQ).
3. Naya Supabase project (sirf is client ka), `supabase/schema.sql` chalayein.
4. Vercel: GitHub repo import karein, framework "Other", baaki `vercel.json` se. Env variables:
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSWORD` (16+ random akshar), `SESSION_SECRET` (32+ random),
   Google Sheet ke liye `GOOGLE_SA_EMAIL`, `GOOGLE_SA_PRIVATE_KEY` (docs/INTEGRATIONS.md).
   Demo login chahiye to `ADMIN_DEMO=true` (sirf naqli data, kuch save nahi hota). Steps: docs/VERCEL.md.
5. Domain `www.skfscorporate.com` jodein (DNS owner OK ke baad).

## Abhi nahi bana / baad mein
Team users/roles aur panel se password badalna (abhi ek admin password env se); Google reviews (client ka asli
Google Business Profile chahiye, nakli review kabhi nahi); GA4/Clarity (consent ke saath).
