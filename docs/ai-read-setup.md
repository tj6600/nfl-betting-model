# AI read: setup (about 5 minutes)

Before each props run, Claude (Anthropic's AI) reads the free news for each game, the way a bettor would, and suggests
small changes to players' roles that our stat models only pick up weeks later:

- **NFL**: carries and targets (rushing yards follow carries; receiving yards and receptions follow targets).
- **NHL**: skater shots and ice time, goalie saves (a goalie who may not start).
- **NBA**: minutes (a minutes limit, a new starter, a teammate back).

It reads ESPN's free injury report (with the beat-writer notes on who is practicing, who starts, who is splitting work),
ESPN team news from the last week, the NFL depth chart, and our own numbers: what the model already expects from each
player next to his last 3 games. Each change is capped at -40% / +50% and shrunk by how confident it is. No Odds API
credits are used.

## Shadow mode (the first 2-3 weeks)

The AI does **not** change any chance, pick, parlay, Bank Builder slip or record. It only adds:

- an **AI xx%** tag beside the normal chance on props it changed, and an **AI read** note in the player's details
  (what it changed and why, plus one line on the game);
- an **AI read (testing)** card at the top of each Model record tab: plain chance vs AI chance on every graded prop it
  changed (accuracy score, hit rates, and who was right when it flipped a lean).

NBA's chance used comes from the books, so there the AI is compared with our props model alone.
Only if the AI chance keeps beating the plain one do we switch it on, sport by sport, and only when you say so.

## What it costs

Each game read is one Claude call (Claude Opus 5.5, medium thinking). Prompts measured on today's slates: about 6,000
tokens per NFL game, 3,200 per NHL game, 2,600 per NBA game. With the reply that is roughly **6-9 cents per game**
(estimate; the real cost of every call is saved in `odds_log/ai_read/`).

- NFL: every game on Monday, then once more within 48 hours of kickoff: about **$2-3 a week**.
- NHL and NBA: each slate read once a day: about **$3-5 a week each**.
- Weekly caps stop it before that: **NFL $4, NHL $4, NBA $3** (last 7 days). When a cap is reached, the rest of the games
  just go without an AI read. Set a monthly spend limit in the Anthropic Console too, so the bill can never go past
  what you choose.

## 1. Get an Anthropic API key

You can reuse the key from the "Ask why" setup, but a separate key makes the costs easier to tell apart.

1. Go to https://console.anthropic.com and sign in.
2. **Settings → Billing**: make sure there is credit ($10 covers a couple of weeks of all three sports).
3. **Settings → Limits**: set a **monthly spend limit** (for example $40).
4. **Settings → API keys → Create key**. Name it `gooner-ai-read` and copy it. You only see it once. Don't paste it in
   chat, email or the repo.

## 2. Put the key where the scheduled runs can use it

The scheduled runs (NFL Monday and Saturday, NHL 4:13 PM, NBA 2:47 PM, ...) run in this project's cloud environment.

1. Open the project's settings → **Cloud environment**, then the gear beside the selected environment (the one the
   scheduled runs use).
2. Under **Environment variables**, add a line:

   ```
   GOONER_AI_KEY=sk-ant-...your key...
   ```

   Use exactly the name `GOONER_AI_KEY`. (Not `ANTHROPIC_API_KEY`: that name would make Claude itself bill your key.)
3. Save. The next scheduled run picks it up; nothing else to do.

Note: an environment variable can be read by anyone who uses that environment and by commands in its sessions. That is
why the spend limit in step 1 matters.

## Optional settings (same place, more lines)

| Variable | Default | What it does |
|---|---|---|
| `GOONER_AI_WEEKLY_NFL` / `_NHL` / `_NBA` | 4 / 4 / 3 | Weekly dollar cap per sport. `0` turns a sport off. |
| `GOONER_AI_MODEL` | `claude-opus-5-5` | `claude-sonnet-5-5` costs about half; `claude-haiku-5-5` a small fraction, with simpler reads. |
| `GOONER_AI_EFFORT` | `medium` | `low` thinks less and costs less; `high` thinks more. |

To turn it off completely, delete `GOONER_AI_KEY`. Everything runs exactly as before without it.
