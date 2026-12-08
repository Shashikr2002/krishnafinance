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
  Ye client ki business site hai, isliye **live ke liye Pro plan** sahi hai. Hobby sirf preview/demo ke liye.
- Image Optimization tab lagta hai jab Vercel ka image optimizer (next/image ya `/_vercel/image`) chale.
  Ye site apni WebP files seedhe deti hai, isliye ye count nahi hona chahiye (page se anuman, Vercel ne saaf nahi likha).

## Supabase

| Cheez | Free | Pro ($25/mahina) |
| --- | --- | --- |
| Database | 500 MB | 8 GB, phir $0.125/GB |
| Egress | 5 GB | 250 GB, phir $0.09/GB |
| Projects | 2 active | - |
| Band hona | 1 hafte koi activity na ho to pause | Kabhi pause nahi |

Ek lead ~1 KB: 500 MB mein lakhon leads aa jayengi. Free project 1 hafte bina activity ke pause hota hai,
isliye live business ke liye Pro behtar hai, ya kam se kam roz admin/form chalta rahe.

## Deploy steps (owner OK ke baad)
1. Supabase: naya project, region Mumbai (`ap-south-1`), SQL Editor mein `supabase/schema.sql` chalayein.
   Settings > API se `SUPABASE_URL` aur `service_role` key lein.
2. Vercel: Add New > Project > GitHub repo `krishnafinance` import. Framework: Other. Build/Output settings mat badlein
   (`vercel.json` khud `node scripts/build.mjs` chalata hai, output `dist`).
3. Environment Variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`,
   aur demo chahiye to `ADMIN_DEMO=true`. Baaki `.env.example` mein.
4. Deploy, phir `https://<project>.vercel.app/admin/` par login aur ek test lead.
5. Domain `www.skfscorporate.com` jodna aur DNS: owner OK ke baad.

## Security note
- Login/form rate limit server ki memory mein hai: Vercel par har function copy ki ginti alag hoti hai, isliye ye
  poori tarah pakki limit nahi. Isliye `ADMIN_PASSWORD` kam se kam 16 random akshar rakhein.
  Zyada traffic ho to limit Supabase/Upstash jaise shared store par le jaayein (follow-up).
- IP sirf Vercel ka header (`x-vercel-forwarded-for` / `x-real-ip`) maana jaata hai jab `VERCEL=1` ho (Vercel khud set karta hai),
  taaki koi nakli header bhej kar limit na tod sake.
