# Vercel + Supabase: limits aur deploy

Jaanch ki tareekh: 8 Dec 2026. Number badal sakte hain, live karne se pehle pages dobara dekh lein.
Sources: [vercel.com/pricing](https://vercel.com/pricing), [vercel.com/docs/plans/hobby](https://vercel.com/docs/plans/hobby),
[vercel.com/legal/terms](https://vercel.com/legal/terms), [Image Optimization pricing](https://vercel.com/docs/image-optimization/limits-and-pricing),
[supabase.com/pricing](https://supabase.com/pricing).

## Vercel (har mahine)

| Cheez | Hobby (free) | Pro ($20/mahina) | Is site par |
| --- | --- | --- | --- |
| Fast Data Transfer | 100 GB | 1 TB, phir $0.15/GB | Home page ~0.5 MB: ~2 lakh visits |
| Edge (CDN) Requests | 10 lakh | 1 crore, phir $2 / 10 lakh | Ek visit ~25 requests: ~40,000 visits |
| Function invocations | 10 lakh | $0.60 / 10 lakh | Sirf form aur admin: bahut kam |
| Active CPU | 4 ghante | $0.128/ghanta se | Form ~50 ms: kaafi |
| ISR reads / writes | 10 lakh / 2 lakh | $0.40 / $4 per 10 lakh | Istemaal nahi (static site) |
| Image transformations | 5,000 | $0.05 / 1,000 | Istemaal nahi: images pehle se WebP |
| Image cache reads / writes | 3 lakh / 1 lakh | $0.40 / $4 per 10 lakh | Istemaal nahi |
| Deployments / din | 100 | 6,000 | Kaafi |
| Function max time | 300 sec | 800 sec tak | 15 sec set hai |

"Is site par" wale anuman hamare hain (page size aur request count se), Vercel ke nahi.

**Zaroori:**
- Hobby limit paar hone par Vercel team ko pause kar sakta hai. Hobby par extra usage khareed nahi sakte.
- Vercel Terms (Section 4, Hobby Plan): Hobby sirf "personal or non-commercial use" ke liye hai.
  Ye client ki business site hai, isliye **live ke liye Pro plan** sahi hai. Hobby sirf preview ke liye.
- Image Optimization tab lagta hai jab Vercel ka image optimizer (next/image ya `/_vercel/image`) chale.
  Ye site apni WebP files seedhe deti hai, isliye ye count nahi hona chahiye (page se anuman, Vercel ne saaf nahi likha).

## Supabase

| Cheez | Free | Pro ($25/mahina) |
| --- | --- | --- |
| Database | 500 MB | 8 GB, phir $0.125/GB |
| File storage (documents) | 1 GB | 100 GB |
| Egress | 5 GB | 250 GB, phir $0.09/GB |
| Projects | 2 active | - |
| Band hona | 1 hafte koi activity na ho to pause | Kabhi pause nahi |

Ek lead ~1 KB: 500 MB mein lakhon leads aa jayengi. Free project 1 hafte bina activity ke pause hota hai,
isliye live business ke liye Pro behtar hai, ya kam se kam roz admin/form chalta rahe.

## Environment variables (Vercel > Settings > Environment Variables, "Production")

| Naam | Zaroori | Kya hai |
| --- | --- | --- |
| `SUPABASE_URL` | haan | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | haan | service_role / secret key. Sirf server par, kabhi browser ya git mein nahi |
| `ADMIN_PASSWORD` | haan | Owner login, kam se kam 10 akshar (16+ random rakhein) |
| `SESSION_SECRET` | haan | 32+ random akshar |
| `DATA_ENCRYPTION_KEY` | documents ke liye haan | 32 random bytes, base64 ya 64 hex. Banane ke liye: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `UPLOAD_AADHAAR` | nahi (default off) | `true` hone par hi Aadhaar card ki copy upload/save hoti hai. Kanooni salah ke bina on na karein |
| `ADMIN_USERNAME`, `ADMIN_IDLE_MINUTES`, `ADMIN_ALLOWED_IPS` | nahi | default: `admin`, `30`, koi bhi network |

Baaki (Sheet, WhatsApp, call, email): `.env.example`. `TURNSTILE_SECRET` (captcha) sirf `/api/lead` par lagta hai, loan/job/contact form par nahi. `ADMIN_DEMO` ab nahi hai; Vercel par pada ho to hata dein.

**Encryption key:**
- Key password manager mein alag se sambhaal kar rakhein. Key kho gayi ya badli to purane poore PAN/khata number aur documents **hamesha ke liye** nahi khulenge. Key badalne (rotation) ka tool abhi nahi hai.
- Key na ho ya galat ho: aavedan phir bhi save hota hai, par poora number aur documents save **nahi** hote (sirf aakhri 4 ank). Aavedak ko screen par ye dikhta hai, aur admin panel mein chetavni.
- Bucket/table na ho: upload fail hota hai aur aavedak ko saaf message milta hai. Bina encryption ke kuch save nahi hota.

**Documents:** har file alag request mein (max 4 MB; photo browser mein chhoti hoti hai). JPG/PNG/PDF (resume aur certificate mein DOC/DOCX bhi). Private bucket `lead-files` mein encrypted. Sirf admin role download kar sakta hai, har baar lead history mein likha jata hai. Lead hatane par files bhi hat jaati hain.

## Deploy steps (owner OK ke baad)
1. Supabase: naya project, region Mumbai (`ap-south-1`). Pehle se live data ho to **backup** lein. SQL Editor mein poora
   `supabase/schema.sql` chalayein (dobara chalana safe hai). Jaanch: Table Editor mein `lead_files`, Storage mein bucket
   `lead-files` aur uske aage **Public nahi** likha ho. Koi storage policy mat banayein.
2. Settings > API se `SUPABASE_URL` aur `service_role` key lein. `DATA_ENCRYPTION_KEY` banayein aur sambhaal lein.
3. Vercel: Add New > Project > GitHub repo `krishnafinance` import. Framework: Other. Build/Output settings mat badlein
   (`vercel.json` khud `node scripts/build.mjs` chalata hai, output `dist`).
4. Upar wale environment variables daalein. **Order zaroori hai:** pehle SQL (1), phir variables (4), tab deploy.
5. Deploy, phir live jaanch: ek test loan aur ek test job aavedan (nakli data) files ke saath; `/admin/` mein login karke number dekhein,
   file download karein, history dekhein, phir test leads hata dein aur Storage mein files hatne ki pushti karein.
6. Domain `www.skfscorporate.com` jodna aur DNS: owner OK ke baad.

## Security note
- Login lock: ek network se 5 galat password = 15 minute; sab network milakar 50. Ginti database mein (`count_login_try`, `schema.sql`).
- Login/form rate limit server ki memory mein hai: Vercel par har function copy ki ginti alag hoti hai, isliye ye
  poori tarah pakki limit nahi. Isliye `ADMIN_PASSWORD` kam se kam 16 random akshar rakhein.
  Zyada traffic ho to limit Supabase/Upstash jaise shared store par le jaayein (follow-up).
- IP sirf Vercel ka header (`x-vercel-forwarded-for` / `x-real-ip`) maana jaata hai jab `VERCEL=1` ho (Vercel khud set karta hai),
  taaki koi nakli header bhej kar limit na tod sake.
