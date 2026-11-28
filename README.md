# CookBook

The Cook family's kitchen list: what's in the pantry, fridge and freezer, what to buy, and what you could make tonight. It's a web app saved to the iPhone home screen.

## How it's built

- `public/`: the app itself (one HTML page, `app.js`, `style.css`). No build step.
- `src/worker.ts`: the server, a Cloudflare Worker. It checks the household's private link and stores everything in a Cloudflare D1 database.
- `src/ai.ts`: the only code that calls Claude: reading receipt and food photos, reading typed or spoken lists, and suggesting kinds of dishes (never recipes).
- `migrations/`: the database tables.

Everything runs on Cloudflare's free plan. The only cost is Claude calls, capped at 60 a day per household (`AI_DAILY_CAP`).

## Who can open it

Each household has a private link ending in `?k=...`. Only a hash of the key is stored. Anyone with the link can see and change that household's list, so share it only with family. To add a household, or make a new link if one leaks:

```sh
npm run household -- "Cook family" https://cookbook.YOUR-SUBDOMAIN.workers.dev
```

## Running checks (on James's PC, not GitHub)

```sh
npm install
npm run check      # type check + tests
npm run dev        # local copy at http://localhost:8787
```

For a local copy, first run `npm run db:migrate:local` and make a local household with `npm run household -- Test http://localhost:8787 --local`.

## Deploying

One time: `npx wrangler login`, `npx wrangler d1 create cookbook` (put the printed `database_id` in `wrangler.jsonc`), then add the Claude key in the Cloudflare dashboard: Workers & Pages → cookbook → Settings → Variables and Secrets → Add → type **Secret**, name `ANTHROPIC_API_KEY`.

Each time:

```sh
npm run check && npm run db:migrate && npm run deploy
```
