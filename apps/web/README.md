# kevPay web

Next.js 16 (App Router) frontend for the kevPay payments platform.
Talks to the `kevpay` backend over `/api/v1/*`.

## Run it

```bash
npm install
cp .env.example .env.local     # point at your backend
npm run dev                    # http://localhost:3001
```

The backend API defaults to port 3000, so run the frontend on 3001:

```bash
npm run dev -- -p 3001
```

`next.config.mjs` proxies `/api/v1/*` to `KEVPAY_API_URL`, so the browser
talks to a single origin and no CORS configuration is needed on either side.
That is the frontend's only env var (see `.env.example`):

```
KEVPAY_API_URL=https://your-kevpay-backend.onrender.com
```

Gateway + identity keys are admin-set in the console, never env.

## What is here

| Route | State |
|---|---|
| `/` | Complete. Marketing page, 11 sections. |
| `/login` | Complete UI. Not wired to the API. |
| `/register` | Complete UI. Not wired to the API. |
| `/dashboard` | Shell plus overview with sample data. |

## What is not here yet

Payments list, settlements, customers, developer keys page, webhook management,
API docs, the API playground, the admin console, and the AI assistant. Each is a
real piece of work rather than a stub, so they are deliberately absent rather
than half-present.

## Design decisions worth knowing

**The flag is the layout, not the paint.** Ghana's flag is three horizontal
bands with a black star. The marketing page is three tonal greens divided by
gold rules. It is not alternating light and dark: a page that flips between
modes mid-scroll makes visitors feel they walked into a different site.

**Red appears exactly twice**, both times carrying meaning: the rule above the
failure section, and a declined gateway. Any more and this reads as a souvenir.

**The dashboard is a light surface.** That is a different context (long sessions,
dense tables), not a light band dropped into a dark page. No single page mixes
the two.

**Money is integers in pesewas, everywhere.** `components/dashboard/Money.tsx`
converts by integer division. No float ever touches a balance on its way to the
screen.

**`unknown` is not a failure.** It has its own amber treatment in the status
pill and its own callout on the overview, because "the gateway never told us and
the customer may have been debited" is a genuinely different thing for a
merchant to look at than a decline.

## Wiring the dashboard to real data

The sample arrays in `src/app/dashboard/page.tsx` should become server-side
fetches. Fetch in the Server Component, not in `useEffect`:

```tsx
export default async function DashboardPage() {
  const res = await fetch(`${process.env.KEVPAY_API_URL}/v1/payment_intents`, {
    headers: { Authorization: "Bearer <your-merchant-secret-key>" },
    cache: "no-store",
  });
  const { data } = await res.json();
  // ...
}
```

The secret key must stay server-side. It never belongs in a Client Component.
