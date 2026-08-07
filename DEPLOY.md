# Deploying Catwalks & Ladders to Cloudflare Pages

This is a Cloudflare Pages project: static HTML in `public/`, API routes as
Pages Functions in `functions/`, database on D1, admin sessions via signed
cookies (no server-side session store needed).

## 1. Push to GitHub

```bash
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/catwalks-and-ladders.git
git push -u origin main
```

## 2. Create the D1 database

In the Cloudflare dashboard: **Workers & Pages → D1 → Create database**,
name it `catwalks-ladders-db`. Copy the database ID it gives you into
`wrangler.toml` (`database_id` field).

Run the schema against it (from your machine, with `wrangler` installed):

```bash
npx wrangler d1 execute catwalks-ladders-db --remote --file=schema.sql
```

## 3. Create the R2 bucket (for proof-of-payment uploads)

**R2 → Create bucket**, name it `catwalks-ladders-uploads`. Nothing else
to configure — the binding in `wrangler.toml` already points to it.

## 4. Connect the Pages project to GitHub

**Workers & Pages → Create → Pages → Connect to Git**, pick your repo.
- **Build output directory:** `public`
- **Build command:** leave blank (nothing to build, it's static HTML)

## 5. Bind D1 and R2 to the Pages project

After the first deploy, go to your Pages project →
**Settings → Functions → D1 database bindings** → add binding named `DB`
pointing to `catwalks-ladders-db`.

Do the same under **R2 bucket bindings** → add binding named `UPLOADS`
pointing to `catwalks-ladders-uploads`.

## 6. Set environment variables

**Settings → Environment variables** (set for both Production and Preview):

```
SESSION_SECRET=<any long random string>
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<your password>

USE_STRIPE=false          # set true once ready to take real payments
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...

RESEND_API_KEY=re_...
EMAIL_FROM=Catwalks & Ladders <orders@catwalk-ladders.com>

CALLMEBOT_PHONE=971XXXXXXXXX
CALLMEBOT_KEY=...

BANK_ACCOUNT_TITLE=ABT STEEL CONTRACTING LLC
BANK_IBAN=AE530030010393487244001
BANK_ACCOUNT_NUMBER=10393487244001
BANK_BIC_SWIFT=ADCBAEAAXXX
BANK_NAME=ABU DHABI COMMERCIAL BANK

SITE_URL=https://catwalk-ladders.com
```

## 7. Custom domain

**Custom domains → Set up a domain** → enter `catwalk-ladders.com`.
If the domain is already on Cloudflare (which it should be, since you're
hosting here), this is a one-click activation — Cloudflare manages the
DNS record for you automatically.

## 8. Stripe webhook

In your Stripe dashboard, add a webhook endpoint pointing to:
```
https://catwalk-ladders.com/api/webhook
```
Event to send: `checkout.session.completed`.

## Done

Every push to `main` on GitHub now auto-deploys. Preview deployments are
created automatically for pull requests and other branches.

---

### What changed from the old Express/SQLite version

- **SQLite file → D1** (Cloudflare's serverless SQLite). Same schema,
  accessed via `env.DB.prepare(...)` instead of a local file.
- **Local file uploads → R2** binding is wired but not yet connected to
  the proof-of-payment screenshot flow in the checkout form — this was a
  file input against `multer` before, which doesn't exist on Workers.
  If you need that back, it's a small addition: read the file from
  `FormData`, `await env.UPLOADS.put(filename, file.stream())`.
- **express-session → signed cookie.** Admin login sets an HMAC-signed
  cookie (`admin_session`) using Web Crypto instead of a server-side
  session store. No extra binding needed for this.
- **Nodemailer/https → fetch.** Resend and CallMeBot are both called via
  `fetch()` now instead of Node's `https` module, which doesn't exist on
  Workers.
