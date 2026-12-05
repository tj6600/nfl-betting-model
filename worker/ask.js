// GoonerGamble "Ask why" (Thomas, 2026-11-25): a Cloudflare Worker that holds the Anthropic API key, so the website never sees
// it. The NFL parlay builder's "Ask why" button sends a question plus the numbers the page already shows for that leg or slip
// (chance, price, edge, flags, recent games); the Worker adds a fixed briefing on how the site builds parlays and asks Claude,
// which answers from those numbers only. Setup: docs/ask-setup.md.
//
// Routes:  POST /ask     { page, context, messages: [{ role: 'user'|'assistant', content }] } -> { answer, used, cap, cached }
//          GET  /status  { used, cap, perPerson, mine } (no question asked, costs nothing)
// Bindings (worker/ask.toml, or the Cloudflare dashboard): KV namespace ASK_KV; secret ANTHROPIC_API_KEY;
// vars DAILY_QUESTIONS (100), PER_PERSON (20), MODEL (claude-opus-5-5), EFFORT (low), ALLOWED_ORIGINS (comma-separated site origins).
//
// Plain fetch to the Messages API (no SDK): the dashboard's paste-in editor can't install packages.

const num = (v, d) => (v != null && v !== '' && isFinite(Number(v)) ? Number(v) : d);
const day = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });   // the question day runs on ET
const MAX_Q = 600, MAX_CTX = 12000, MAX_TURNS = 8, CACHE_HOURS = 6;

// How the site works. Kept stable (and first) so the API can cache it between questions.
const BRIEFING = `You answer questions on GoonerGamble, a personal sports-betting research site. People ask why the NFL parlay
builder suggested a leg or a slip, what a number means, or how parlays are made. Each question comes with a JSON "context" holding
the exact numbers the page shows. Answer only from that context and the facts below. If the answer isn't there, say the model
doesn't track it. Never invent stats, injuries, news, or odds, and never claim to know how a game will go.

Style: plain sentences a casual bettor understands, under about 150 words unless asked for more. No headings or tables; short "- "
bullets are fine. Use the page's own words (chance, edge, Fanatics price, alt line, flag). Give numbers as the page does
(58%, +3.2 pts, -145). You may say a leg looks risky and why, but this is not financial advice: say so only if asked for a bet.

How the NFL board works:
- Chance ("p"): the model's chance the leg hits. Game lines come from the game model. Yards and receptions props blend the yards
  model 50/50 with the books' no-vig chance, because the model alone was overconfident on past lines. Anytime TD comes from the
  touchdown model (red-zone work, carries, targets, team expected points).
- Book chance ("book_p"): the book's price turned into a chance with the margin removed.
- Edge ("pts"): chance minus book chance, in points. +3 pts means the model thinks it hits 3 points more often than the price says.
- EV: chance times the decimal price, minus 1. +10% means about +$1 per $10 in the long run if the chance is right.
- Prices are at the user's book: Fanatics first, DraftKings if Fanatics doesn't offer it; FanDuel shown for comparison only.
- Alt lines ("2+ receptions", "40+ rec yds"): the same stat at another number. Lower rungs hit more often and pay less.
- "season" ("7/9"): how many of his games this season that exact line and side would have hit.
- Flags: "small role" = few carries/targets a game, so the chance is less reliable. "Check role" = missed his last game, moved down
  the depth chart, or model and line more than 25% apart (the book likely knows something). "season disagrees" = this side has hit
  in few of his games this season. "trend disagrees" = his last 3 games all went the other way, so the model may lag a role change;
  following the trend with an alt line is safer. Flagged legs are kept out of normal suggestions.

How suggestions are built (mode "likely" = Most likely to hit, "value" = Best value, "high" = High hit, "mix" = 2-leg mix):
- Most likely to hit: legs 55%+ to hit with at least +1 pt edge (alt lines need 0+), ranked by chance. For 3+ legs, alt lines that
  are 70%+ to hit, at most 3 pts worse than the price and -500 or longer go first.
- Best value: legs 55%+ with +3 pts edge first, ranked by edge, then near-value legs (52%+, +1.5 pts).
- High hit: only legs 75%+ to hit, priced -400 or longer, no flags, likeliest first, up to 3 legs, never filled with weaker legs.
  In past weeks 2-leg slips like these won 18 of 25 at about -180; 3-leg ones lost. Built for hitting, not payout.
- 2-leg mix: the top 2-leg suggestions of Most likely to hit and Best value together, no leg twice (both 2-leg sets made money).
- Main-line rushing Unders are left out of every suggestion: they hit 40% when the board said 60% (the model lags a back's growing role).
- An Over on yards or receptions under 60% is swapped for the same player's alt line that is 60%+ and fairly priced ("safer alt").
- One leg per player and market in a slip, usually one leg per game, at most half the slip from one market. The 6 suggestions never
  share a leg, a player, a market, or a game's winner, so they don't all win or lose together.
- When there aren't enough legs that meet the bar, the slip is filled (marked ⚠ "filled"): likely alt lines (60%+, -500 or longer)
  first, then next-best legs. Most likely to hit never fills with legs under 40%. Filler can include flagged legs.
- Same-game legs: a game simulation (20,000 draws, correlations from 2021-25 games) decides how often they hit together, e.g. a QB's
  yards and his top receiver's rise together; a leg that moves with the slip's other legs from its game can be picked over a
  slightly likelier one. Legs from different games just multiply.
- ★ leg count: the size whose top slip grows a bankroll fastest (Kelly growth, each leg's chance cut 2 points for model error).
- Slip chance: all legs hitting (simulated for same-game legs). Book odds: legs' prices multiplied, unless the user typed the book's
  own parlay price (same-game parlays are priced with the book's own correlation math).
Track record: likely legs have been well calibrated (they hit about as often as said); main-line Overs ran a bit under their
chance on past lines; parlays lose often even when every leg is likely, because the chances multiply.`;

function corsHeaders(req, env) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get('Origin') || '';
  const h = { 'Vary': 'Origin', 'Cache-Control': 'no-store', 'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
  return [h, allowed.includes(origin) || allowed.includes('*')];
}
const reply = (body, status, headers) => new Response(JSON.stringify(body), { status, headers });

async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
// a person = a hash of their IP address and the day (no IP is stored)
const who = async (req) => sha((req.headers.get('CF-Connecting-IP') || 'unknown') + '|' + day());

async function counts(env, req) {
  const d = day(), me = await who(req);
  return { used: num(await env.ASK_KV.get('ask:n:' + d), 0), mine: num(await env.ASK_KV.get(`ask:p:${d}:${me}`), 0), me, d,
    cap: num(env.DAILY_QUESTIONS, 100), perPerson: num(env.PER_PERSON, 20) };
}

export default {
  async fetch(req, env) {
    const [headers, ok] = corsHeaders(req, env);
    try { return await handle(req, env, headers, ok); }
    catch (e) { return reply({ error: `The Ask Worker hit an error: ${String(e && e.message || e).slice(0, 200)}` }, 500, headers); }
  },
};

async function handle(req, env, headers, ok) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (!ok) return reply({ error: `This site (${req.headers.get('Origin') || 'no origin'}) is not in the Worker's ALLOWED_ORIGINS setting.` }, 403, headers);
  if (!env.ASK_KV) return reply({ error: 'The Worker has no ASK_KV storage binding yet (Settings, Bindings, KV namespace named ASK_KV).' }, 500, headers);
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (req.method === 'GET' && path === '/status') {
    const c = await counts(env, req);
    return reply({ used: c.used, cap: c.cap, perPerson: c.perPerson, mine: c.mine }, 200, headers);
  }
  if (req.method !== 'POST' || path !== '/ask') return reply({ error: 'Unknown route.' }, 404, headers);

  // ---- check the question
  let body; try { body = await req.json(); } catch (e) { return reply({ error: 'Bad request.' }, 400, headers); }
  const ctx = JSON.stringify(body && body.context || {});
  const msgs = Array.isArray(body && body.messages) ? body.messages.slice(-MAX_TURNS) : [];
  if (!msgs.length || ctx.length > MAX_CTX) return reply({ error: 'That question is too long.' }, 400, headers);
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i], want = (msgs.length - 1 - i) % 2 === 0 ? 'user' : 'assistant';   // alternating, ending with the user
    if (!m || m.role !== want || typeof m.content !== 'string' || !m.content.trim() || m.content.length > (want === 'user' ? MAX_Q : 2500))
      return reply({ error: 'That question is too long or out of order.' }, 400, headers);
  }

  // ---- the same first question about the same numbers was answered recently: share it (costs nothing)
  const c = await counts(env, req);
  const key = msgs.length === 1 ? 'ask:c:' + await sha(String(body.page || '') + '|' + ctx + '|' + msgs[0].content.trim().toLowerCase()) : null;
  if (key) { const hit = await env.ASK_KV.get(key); if (hit) return reply({ answer: hit, used: c.used, cap: c.cap, cached: true }, 200, headers); }

  // ---- limits: questions per day for the whole site, and per person
  if (c.used >= c.cap) return reply({ error: `Today's ${c.cap} questions are used up. They reset at midnight ET.` }, 429, headers);
  if (c.mine >= c.perPerson) return reply({ error: `You've asked ${c.perPerson} questions today, the most allowed. They reset at midnight ET.` }, 429, headers);
  if (!env.ANTHROPIC_API_KEY) return reply({ error: 'The Worker has no ANTHROPIC_API_KEY secret yet.' }, 500, headers);

  // ---- ask Claude: the briefing (cached), then the page's numbers with the first question
  const messages = msgs.map((m, i) => ({ role: m.role, content: i === 0
    ? `Page: ${String(body.page || 'nfl').slice(0, 20)}\nContext (the numbers on the page right now):\n${ctx}\n\nQuestion: ${m.content.trim()}` : m.content.trim() }));
  const model = String(env.MODEL || 'claude-opus-5-5');
  const payload = { model, max_tokens: 4000, system: [{ type: 'text', text: BRIEFING, cache_control: { type: 'ephemeral' } }],
    output_config: { effort: String(env.EFFORT || 'low') }, messages };
  const hdr = { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21' };
  // if a safety check declines, the API retries on a fallback model in the same call (Opus/Sonnet/Fable only)
  if (/^claude-(opus|sonnet|fable)/.test(model)) { payload.fallbacks = 'default'; hdr['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: hdr, body: JSON.stringify(payload) });
  if (!r.ok) {
    const why = r.status === 429 || r.status === 529 ? 'The AI is busy right now. Try again in a minute.'
      : r.status === 401 ? 'The Worker\'s ANTHROPIC_API_KEY was refused. Check the key.'
      : r.status === 400 && /credit|billing/i.test(await r.text()) ? 'The Anthropic account is out of credit or over its spend limit.'
      : `The AI service said ${r.status}.`;
    return reply({ error: why }, 502, headers);
  }
  const out = await r.json();
  // count it once the API answered (it was billed)
  await env.ASK_KV.put('ask:n:' + c.d, String(c.used + 1), { expirationTtl: 3 * 86400 });
  await env.ASK_KV.put(`ask:p:${c.d}:${c.me}`, String(c.mine + 1), { expirationTtl: 2 * 86400 });
  if (out.stop_reason === 'refusal') return reply({ error: 'The AI declined that question. Try asking it another way.' }, 200, headers);
  const answer = (out.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!answer) return reply({ error: 'The AI gave no answer. Try again.' }, 502, headers);
  if (key && out.stop_reason === 'end_turn') await env.ASK_KV.put(key, answer, { expirationTtl: CACHE_HOURS * 3600 });
  return reply({ answer, used: c.used + 1, cap: c.cap, cached: false }, 200, headers);
}
