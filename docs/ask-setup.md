# "Ask why" AI chat: setup (about 15 minutes)

The NFL parlay builder can show a **? Why** button on each leg in the slip and an **Ask about this slip** button under it.
Both open a chat where anyone can ask why a leg was picked, what a number means, or how parlays are made. The answers
come from Claude (Anthropic's AI). It only gets the numbers the page already shows plus a fixed briefing on how the site
builds parlays (in `worker/ask.js`), and it's told not to invent stats or news.

The Anthropic API key must never be in the website, so a small Cloudflare Worker (`worker/ask.js`) holds it, the same
way the live-odds Worker holds the Odds API key. The buttons stay hidden until the Worker's address is in
`board/site/live-config.js`.

## What it costs

- Each question costs a few cents with the default model (Claude Opus 5.5, thinking set to `low`). A repeat of the same
  first question about the same slip within 6 hours reuses the saved answer for free.
- **100 questions a day** for the whole site, and **20 per person** a day. Both reset at midnight ET. At the default
  model, the most a full day could cost is about $3–4.
- Set a monthly spend limit in the Anthropic Console (step 1) so the bill can never go past what you choose.
- For a much cheaper version, set `MODEL` to `claude-haiku-5-5` (step 4). Answers are simpler, at a small fraction of a
  cent each.

## 1. Get an Anthropic API key

1. Go to https://console.anthropic.com and sign up or sign in.
2. **Settings → Billing**: add a payment method and buy some credit ($5–10 is plenty to start).
3. **Settings → Limits**: set a **monthly spend limit** (for example $20). When it's reached, the chat says so and stops.
4. **Settings → API keys → Create key**. Name it `gooner-ask` and copy it. You only see it once. Don't paste it in
   chat, email or the repo; it goes only into the Worker in step 4.

## 2. Create the Worker

1. Log in at https://dash.cloudflare.com (the same account as the live-odds Worker).
2. **Workers & Pages → Create → Create Worker**. Name it `gooner-ask`, then **Deploy**.
3. **Edit code**, delete the sample, paste all of `worker/ask.js` from the repo, then **Deploy**.

## 3. Give it storage (daily counters and saved answers)

1. **Storage & Databases → KV → Create**, name it `gooner-ask`.
2. Back in the Worker: **Settings → Bindings → Add → KV namespace**. Variable name `ASK_KV`, namespace `gooner-ask`.

## 4. Add the key and settings

In the Worker: **Settings → Variables and Secrets → Add**:

| Type   | Name                | Value                                          |
|--------|---------------------|------------------------------------------------|
| Secret | `ANTHROPIC_API_KEY` | the key from step 1                            |
| Text   | `DAILY_QUESTIONS`   | `100`                                          |
| Text   | `PER_PERSON`        | `20`                                           |
| Text   | `MODEL`             | `claude-opus-5-5`                              |
| Text   | `EFFORT`            | `low`                                          |
| Text   | `ALLOWED_ORIGINS`   | `https://nfl-betting-model-u14v.onrender.com`  |

Choose **Secret** for the key so nobody can read it back. Then **Deploy**.

To check it, open `https://gooner-ask.<your-subdomain>.workers.dev/status` in a browser. It answers "This site is not
allowed" because the browser isn't the board, which means it's running. No question is asked and nothing is spent.

## 5. Turn the buttons on

Send the Worker address (`https://gooner-ask.<your-subdomain>.workers.dev`) in the thread and it gets put in
`board/site/live-config.js`. Or edit that file yourself on the `epa-model` branch:

```js
window.GG_ASK_WORKER = 'https://gooner-ask.<your-subdomain>.workers.dev';
```

Render redeploys and the buttons appear on slips in the NFL parlay builder.

## Command-line alternative

From `worker/`: put the KV namespace id in `ask.toml`, then `npx wrangler deploy -c ask.toml` and
`npx wrangler secret put ANTHROPIC_API_KEY -c ask.toml`.

## Changing it later

- Limits and model: edit `DAILY_QUESTIONS`, `PER_PERSON`, `MODEL` or `EFFORT` under the Worker's **Settings → Variables
  and Secrets** and deploy.
- What the AI knows about the site: the `BRIEFING` text at the top of `worker/ask.js`. Update it when the parlay rules
  change, then paste the file into the Worker again.
- Usage and cost show in the Anthropic Console under **Usage**.
