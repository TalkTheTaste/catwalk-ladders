# CustomLadders by ABT — Setup Guide

## 1. Upload to Hostinger

Upload the entire project folder to your Hostinger Node.js hosting.
Do NOT upload node_modules/ — install them on the server.

## 2. Create your .env file

Copy .env.example to .env and fill in every value:

```
cp .env.example .env
nano .env
```

Required values:
- STRIPE_SECRET_KEY — your Stripe secret key (from dashboard.stripe.com/apikeys)
- STRIPE_WEBHOOK_SECRET — get this after setting up webhook (step 4)
- SESSION_SECRET — any long random string (64+ chars)
- ADMIN_USERNAME — your admin dashboard username
- ADMIN_PASSWORD — strong password for admin dashboard
- SMTP_PASS — Gmail App Password (NOT your real password)
- SITE_URL — your actual domain, e.g. https://customladders.yourdomain.com

## 3. Install dependencies

```
npm install
```

## 4. Set up Stripe Webhook

1. Go to https://dashboard.stripe.com/webhooks
2. Click "Add endpoint"
3. URL: https://your-domain.com/api/webhook
4. Select events:
   - checkout.session.completed
   - payment_intent.payment_failed
5. Copy the "Signing secret" → paste as STRIPE_WEBHOOK_SECRET in .env

## 5. Set up Gmail App Password

1. Go to myaccount.google.com/apppasswords
2. Create an app password for "Mail"
3. Copy the 16-character password → paste as SMTP_PASS in .env

## 6. Start the server

```
npm start
```

On Hostinger Node.js hosting, set the startup file to: server.js

## 7. Access your admin dashboard

Go to: https://your-domain.com/admin
Login with your ADMIN_USERNAME and ADMIN_PASSWORD

## Order Flow

1. Customer configures ladder on site
2. Fills in their details
3. Clicks "Pay with Stripe" → redirected to Stripe Checkout
4. Pays on Stripe (card / Apple Pay / Google Pay)
5. Stripe redirects back to /success
6. Stripe webhook fires → order saved to DB → emails sent
7. You receive email at tttalkthetech@gmail.com
8. Customer receives confirmation email
9. Manage order status at /admin

## Order Statuses

- awaiting_payment → payment not yet confirmed
- payment_verified → Stripe confirmed payment
- in_production → you're building the ladder
- out_for_delivery → on its way
- completed → done
- cancelled → cancelled (auto-emails customer)

## Stripe Dashboard

Every paid order appears in your Stripe dashboard at:
https://dashboard.stripe.com/payments

Order ref, customer name, phone, and configuration are stored
in the payment metadata — visible directly in Stripe.
