# Live odds button: setup (about 10 minutes, free Cloudflare account)

The NFL and NHL parlay builders' **↻ Refresh odds** button gets one game's current Fanatics, DraftKings and FanDuel odds on demand.
The Odds API key must never be in the website, so a small Cloudflare Worker (`worker/odds-refresh.js`) holds it and does
the pull. The site only knows the Worker's address.

How it spends credits:

- One fresh pull = one game, 3 books: NFL 12 markets = **up to 12 credits**; NHL 7 markets (moneyline, puck line, total,
  shots on goal, goalie saves and the two alt ladders) = **up to 7 credits**. Markets a game doesn't list aren't charged.
- Anyone who taps the same game within **10 minutes** gets the saved copy: **0 credits**.
- It stops for the day at **200 credits** (about 16 fresh pulls) and resets at midnight ET.
- It also stops when the account has fewer than **1,500 credits** left, so the scheduled runs always have theirs.

All three numbers are settings on the Worker (below), so you can change them without touching the site.

## 1. Create the Worker

1. Sign up or log in at https://dash.cloudflare.com (the free plan is enough).
2. **Workers & Pages → Create → Create Worker**. Name it `gooner-odds`, then **Deploy**.
3. **Edit code**, delete the sample, paste all of `worker/odds-refresh.js` from the repo, then **Deploy**.

## 2. Give it storage (the shared cache and the daily counter)

1. **Storage & Databases → KV → Create**, name it `gooner-odds`.
2. Back in the Worker: **Settings → Bindings → Add → KV namespace**. Variable name `ODDS_KV`, namespace `gooner-odds`.

## 3. Add the key and settings

In the Worker: **Settings → Variables and Secrets → Add**:

| Type   | Name              | Value                                          |
|--------|-------------------|------------------------------------------------|
| Secret | `ODDS_API_KEY`    | your Odds API key (the same one the runs use) |
| Text   | `DAILY_CAP`       | `200`                                          |
| Text   | `CACHE_MINUTES`   | `10`                                           |
| Text   | `MIN_REMAINING`   | `1500`                                         |
| Text   | `ALLOWED_ORIGINS` | `https://nfl-betting-model-u14v.onrender.com`  |

Choose **Secret** (encrypted) for the key, so nobody can read it back, you included. Then **Deploy**.

To check it, open `https://gooner-odds.<your-subdomain>.workers.dev/status` in a browser. It answers "This site is not
allowed" because the browser isn't the board, which means it's working. Nothing is pulled and no credits are used.

## 4. Turn the button on

Send the Worker address (`https://gooner-odds.<your-subdomain>.workers.dev`) in the thread and it gets put in
`board/site/live-config.js`. Or edit that file yourself on the `epa-model` branch:

```js
window.GG_ODDS_WORKER = 'https://gooner-odds.<your-subdomain>.workers.dev';
```

Render redeploys and the button shows up in the NFL parlay builder when a game is picked or the slip has legs.
While the address is empty, the button stays hidden.

## Command-line alternative

From `worker/`: put the KV namespace id in `wrangler.toml`, then `npx wrangler deploy` and
`npx wrangler secret put ODDS_API_KEY`.

## Adding NHL (2026-11-28)

The NHL button needs the Worker's new code: open the `gooner-odds` Worker, **Edit code**, replace it with all of
`worker/odds-refresh.js` from the repo, and **Deploy**. Nothing else changes (same key, storage, settings and daily cap,
which NFL and NHL share). Until then the NHL button shows greyed out with a note saying so.

## Changing the limits later

Edit `DAILY_CAP`, `CACHE_MINUTES` or `MIN_REMAINING` under the Worker's **Settings → Variables and Secrets** and
deploy. The Worker's `/status` answer (from the board) shows today's spend. Each pull also shows in The Odds API's usage
like any other request.
