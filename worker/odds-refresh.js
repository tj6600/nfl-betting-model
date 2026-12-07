// GoonerGamble live odds refresh (Thomas, 2026-11-23): a Cloudflare Worker that holds the Odds API key, so the website never
// sees it. The NFL and NHL boards' "Live odds" button asks it for one game; the Worker pulls that game's odds from The Odds API at
// most once per CACHE_MINUTES (every other tap in that window, from anyone, gets the saved copy for 0 credits) and stops
// pulling for the day once DAILY_CAP credits are spent, or when the account has fewer than MIN_REMAINING credits left
// (so the scheduled runs always have theirs).
//
// Routes:  GET /nfl/<event id>, GET /nhl/<event id>   one game's odds (The Odds API's event-odds JSON) plus { live: { at, cached, spent, cap } }
//          GET /status[?nfl=<event id> | ?nhl=<event id>]   { spent, cap, remaining, floor, cacheMinutes[, game: { at, free }] } (no pull, 0 credits)
//          GET /saved/<nfl|nhl>/<event id>   { at, data } the last copy of that game, never pulls (0 credits), for the scheduled runs
//          GET /ladder-update   starts the "Ladder Sunday 4 PM" GitHub workflow by hand (the Ladder page's button, Thomas
//                               2026-12-06): grades every league's open rung from ESPN and picks the next. No odds credits.
//                               Needs secret GH_TOKEN (fine-grained GitHub token, this repo only, Actions: Read and write);
//                               var GH_REPO (default tj6600/nfl-betting-model). At most one start every 2 minutes.
// Bindings (worker/wrangler.toml, or the Cloudflare dashboard): KV namespace ODDS_KV; secret ODDS_API_KEY;
// vars DAILY_CAP (200), CACHE_MINUTES (10), MIN_REMAINING (1500), ALLOWED_ORIGINS (comma-separated site origins).
const SPORTS = {
  nfl: {
    key: 'americanfootball_nfl',
    markets: ['h2h', 'spreads', 'totals', 'player_anytime_td', 'player_rush_yds', 'player_reception_yds', 'player_receptions',
      'player_pass_yds', 'player_rush_yds_alternate', 'player_reception_yds_alternate', 'player_receptions_alternate',
      'player_pass_yds_alternate'],
  },
  // NHL (Thomas, 2026-11-28): game lines, shots on goal and goalie saves with their alt ladders (Fanatics lists only the ladders)
  nhl: {
    key: 'icehockey_nhl',
    markets: ['h2h', 'spreads', 'totals', 'player_shots_on_goal', 'player_total_saves', 'player_shots_on_goal_alternate',
      'player_total_saves_alternate'],
  },
};
const BOOKS = 'fanatics,draftkings,fanduel';   // 3 bookmakers = 1 region's cost
const num = (v, d) => (v != null && v !== '' && isFinite(Number(v)) ? Number(v) : d);
// the credit day runs on US Eastern time, like the scheduled runs
const day = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

function corsHeaders(req, env) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get('Origin') || '';
  const h = { 'Vary': 'Origin', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
  h.ok = allowed.includes(origin) || allowed.includes('*');
  // every answer carries CORS headers, so a page can read why it was refused (refusals never pull odds or reveal anything)
  h['Access-Control-Allow-Origin'] = origin || '*';
  h['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  return h;
}
const reply = (body, status, headers) => new Response(JSON.stringify(body), { status, headers });

async function budget(env) {
  const spent = num(await env.ODDS_KV.get('spent:' + day()), 0);
  const remaining = num(await env.ODDS_KV.get('remaining'), null);
  return { spent, cap: num(env.DAILY_CAP, 200), remaining, floor: num(env.MIN_REMAINING, 1500) };
}

export default {
  async fetch(req, env) {
    let headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': req.headers.get('Origin') || '*', 'Cache-Control': 'no-store' };
    try { headers = corsHeaders(req, env); const ok = headers.ok; delete headers.ok; return await handle(req, env, headers, ok); }
    catch (e) { return reply({ error: `The live odds Worker hit an error: ${String(e && e.message || e).slice(0, 200)}` }, 500, headers); }
  },
};

async function handle(req, env, headers, ok) {
  {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'GET') return reply({ error: 'GET only' }, 405, headers);
    if (!ok) return reply({ error: `This site (${req.headers.get('Origin') || 'no origin'}) is not in the Worker's ALLOWED_ORIGINS setting.` }, 403, headers);
    if (!env.ODDS_KV) return reply({ error: 'The Worker has no ODDS_KV storage binding yet (Settings, Bindings, KV namespace named ODDS_KV).' }, 500, headers);
    const url = new URL(req.url), parts = url.pathname.split('/').filter(Boolean);
    const cacheMin = num(env.CACHE_MINUTES, 10);
    if (parts[0] === 'ladder-update') {
      if (!env.GH_TOKEN) return reply({ error: 'The Worker has no GH_TOKEN secret yet (a GitHub token that can start Actions on the repo).' }, 500, headers);
      const last = num(await env.ODDS_KV.get('ladder:last'), 0);
      if (Date.now() - last < 120000) return reply({ ok: true, note: 'An update started under 2 minutes ago.' }, 200, headers);
      const repo = env.GH_REPO || 'tj6600/nfl-betting-model';
      const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/ladder-nfl.yml/dispatches`, {
        method: 'POST', body: JSON.stringify({ ref: 'epa-model' }),
        headers: { Authorization: 'Bearer ' + env.GH_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'betting-model-ladder', 'Content-Type': 'application/json' },
      });
      if (r.status !== 204) return reply({ error: `GitHub said ${r.status}: ${(await r.text()).slice(0, 200)}` }, 502, headers);
      await env.ODDS_KV.put('ladder:last', String(Date.now()), { expirationTtl: 3600 });
      return reply({ ok: true }, 200, headers);
    }
    if (parts[0] === 'status') {   // what a tap would cost right now: shown under the board's button
      const out = { ...(await budget(env)), cacheMinutes: cacheMin };
      for (const sp of Object.keys(SPORTS)) {
        const gid = url.searchParams.get(sp) || '';
        if (!/^[0-9a-f]{32}$/.test(gid)) continue;
        const s = await env.ODDS_KV.get(`odds:${sp}:${gid}`, 'json');
        out.game = { at: s ? s.at : null, free: !!s && Date.now() - s.at < cacheMin * 60e3 };
      }
      return reply(out, 200, headers);
    }

    // the last saved copy of one game, without pulling (0 credits): the scheduled runs reuse a fresh Refresh odds pull instead
    // of paying for the same game again (livecache.py, Thomas 2026-12-01)
    if (parts[0] === 'saved') {
      if (!SPORTS[parts[1]] || !/^[0-9a-f]{32}$/.test(parts[2] || '')) return reply({ error: 'Unknown game.' }, 404, headers);
      const s = await env.ODDS_KV.get(`odds:${parts[1]}:${parts[2]}`, 'json');
      return reply(s ? { at: s.at, data: s.data } : { at: null }, 200, headers);
    }

    const sport = SPORTS[parts[0]], id = parts[1] || '';
    if (!sport || !/^[0-9a-f]{32}$/.test(id)) return reply({ error: 'Unknown game.' }, 404, headers);
    const ck = `odds:${parts[0]}:${id}`;
    const saved = await env.ODDS_KV.get(ck, 'json');
    const b = await budget(env);
    const meta = (at, cached, extra) => ({ at, cached, spent: b.spent, cap: b.cap, cacheMinutes: cacheMin, ...extra });
    // someone pulled this game in the last CACHE_MINUTES: share it (0 credits)
    if (saved && Date.now() - saved.at < cacheMin * 60e3) return reply({ ...saved.data, live: meta(saved.at, true) }, 200, headers);
    // out of today's credits, or the account is low: hand back the last copy (if any) and say why
    const est = sport.markets.length;
    const stop = b.spent + est > b.cap ? `Today's live-odds credits are used up (${b.spent} of ${b.cap}). They reset at midnight ET.`
      : b.remaining != null && b.remaining < b.floor ? `Live odds are paused: the odds account is down to ${b.remaining} credits, which are saved for the scheduled pulls.`
      : null;
    if (stop) return saved ? reply({ ...saved.data, live: meta(saved.at, true, { stopped: stop }) }, 200, headers) : reply({ error: stop }, 429, headers);
    if (!env.ODDS_API_KEY) return reply({ error: 'The Worker has no ODDS_API_KEY secret yet.' }, 500, headers);

    const q = new URLSearchParams({ apiKey: env.ODDS_API_KEY, bookmakers: BOOKS, markets: sport.markets.join(','), oddsFormat: 'american',
      dateFormat: 'iso', includeSids: 'true', includeLinks: 'true' });
    const r = await fetch(`https://api.the-odds-api.com/v4/sports/${sport.key}/events/${id}/odds?${q}`);
    const used = num(r.headers.get('x-requests-last'), r.ok ? est : 0), left = r.headers.get('x-requests-remaining');
    const spent = b.spent + used;
    if (used) await env.ODDS_KV.put('spent:' + day(), String(spent), { expirationTtl: 3 * 86400 });
    if (left != null) await env.ODDS_KV.put('remaining', String(left));
    if (!r.ok) {
      const why = r.status === 404 ? 'The odds service no longer lists this game (it may have started).' : `The odds service said ${r.status}.`;
      return saved ? reply({ ...saved.data, live: meta(saved.at, true, { stopped: why }) }, 200, headers) : reply({ error: why }, 502, headers);
    }
    const data = await r.json(), at = Date.now();
    await env.ODDS_KV.put(ck, JSON.stringify({ at, data }), { expirationTtl: 2 * 86400 });
    return reply({ ...data, live: { at, cached: false, spent, cap: b.cap, cacheMinutes: cacheMin, credits: used } }, 200, headers);
  }
}
