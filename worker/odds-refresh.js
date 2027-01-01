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
//          GET /ladder-refresh/<nfl|nba|nhl>   starts the "Ladder refresh" workflow for that league (the Ladder page's Refresh
//                               chance button, Thomas 2026-12-16): re-prices the open rung, injuries, AI read. Same GH_TOKEN.
//          POST /sug/<nfl|nhl>   body (JSON): { day, games: [event ids], starts, modes } the Parlays tab as a board re-picked it
//                               right after a Refresh odds (Thomas, 2026-12-24). Kept 14 days only if every listed game has a pull
//                               saved here in the last 30 minutes. 0 credits.
//          GET  /sug/<nfl|nhl>/list   { logs: [{ at, day, starts, modes, games }] } for the board and grading runs (livecache.sug_logs),
//                               which save each one as a Parlays tab log, so the Model record grades what the page showed.
//          POST /push/subscribe   body: a phone's alert code (gg1....) from the bell page. Saved in ODDS_KV, so nobody has to
//          POST /push/unsubscribe       paste codes into GitHub any more (Thomas, 2026-12-07). Max 1,000 phones.
//          GET  /push/list        { codes } for the runs' alerts (scripts/push_alert.py); needs header X-Push-Key = secret PUSH_KEY
//          POST /push/gone        body: endpoints (one per line) the push services said are gone; needs X-Push-Key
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
  h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
  return h;
}
const reply = (body, status, headers) => new Response(JSON.stringify(body), { status, headers });

async function budget(env) {
  const spent = num(await env.ODDS_KV.get('spent:' + day()), 0);
  const remaining = num(await env.ODDS_KV.get('remaining'), null);
  return { spent, cap: num(env.DAILY_CAP, 200), remaining, floor: num(env.MIN_REMAINING, 1500) };
}

// Timers (Thomas, 2027-01-01: GitHub ran the NFL props watcher's 2-hour schedule only ~3 times a day, hours late):
// a Cloudflare Cron Trigger on this Worker (Settings, Triggers, Cron Triggers: 7 1,3,13,15,17,19,21,23 * * *, which is
// about 8 AM to 10 PM ET every 2 hours) starts the "NFL props watch" GitHub workflow on time. Same GH_TOKEN as the Ladder
// buttons. Starting it costs no odds credits (the watcher's own 0-credit probe and 200-a-week cap still apply).
const TIMED = ['nfl-props-watch.yml'];

async function runTimed(env) {
  if (!env.GH_TOKEN) { console.log('timer: no GH_TOKEN secret'); return; }
  const repo = env.GH_REPO || 'tj6600/nfl-betting-model';
  for (const wf of TIMED) {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`, {
      method: 'POST', body: JSON.stringify({ ref: 'epa-model' }),
      headers: { Authorization: 'Bearer ' + env.GH_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'betting-model-timer', 'Content-Type': 'application/json' },
    });
    console.log('timer', wf, r.status);
    if (env.ODDS_KV) await env.ODDS_KV.put('timer:' + wf, JSON.stringify({ at: Date.now(), status: r.status }), { expirationTtl: 7 * 86400 });
  }
}

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(runTimed(env)); },
  async fetch(req, env) {
    let headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': req.headers.get('Origin') || '*', 'Cache-Control': 'no-store' };
    try { headers = corsHeaders(req, env); const ok = headers.ok; delete headers.ok; return await handle(req, env, headers, ok); }
    catch (e) { return reply({ error: `The live odds Worker hit an error: ${String(e && e.message || e).slice(0, 200)}` }, 500, headers); }
  },
};

async function handle(req, env, headers, ok) {
  {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const path = new URL(req.url).pathname;
    if (path.startsWith('/push/')) return await pushRoute(req, env, headers, ok, path);
    if (path.startsWith('/sug/')) return await sugRoute(req, env, headers, ok, path);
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
    // Ladder Refresh chance button (Thomas, 2026-12-16): starts the "Ladder refresh" workflow for one league, which re-prices
    // that ladder's open rung (its own markets only, ~1-2 credits a game, capped per day in scripts/ladder_refresh.py),
    // checks injuries and the AI read, and rebuilds the Ladder page. At most one start per league every 2 minutes.
    if (parts[0] === 'ladder-refresh') {
      const lg = String(parts[1] || '').toUpperCase();
      if (!['NFL', 'NBA', 'NHL'].includes(lg)) return reply({ error: 'Unknown league.' }, 404, headers);
      if (!env.GH_TOKEN) return reply({ error: 'The Worker has no GH_TOKEN secret yet (a GitHub token that can start Actions on the repo).' }, 500, headers);
      const lk = 'ladder:refresh:' + lg, last = num(await env.ODDS_KV.get(lk), 0);
      if (Date.now() - last < 120000) return reply({ ok: true, note: 'A recheck of this rung started under 2 minutes ago. This page updates by itself when it is done.' }, 200, headers);
      const repo = env.GH_REPO || 'tj6600/nfl-betting-model';
      const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/ladder-refresh.yml/dispatches`, {
        method: 'POST', body: JSON.stringify({ ref: 'epa-model', inputs: { league: lg } }),
        headers: { Authorization: 'Bearer ' + env.GH_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'betting-model-ladder', 'Content-Type': 'application/json' },
      });
      if (r.status !== 204) return reply({ error: `GitHub said ${r.status}: ${(await r.text()).slice(0, 200)}` }, 502, headers);
      await env.ODDS_KV.put(lk, String(Date.now()), { expirationTtl: 3600 });
      return reply({ ok: true }, 200, headers);
    }
    if (parts[0] === 'timer') {   // when the Worker last started each timed workflow (free, for checking the cron runs)
      const out = {};
      for (const wf of TIMED) out[wf] = await env.ODDS_KV.get('timer:' + wf, 'json');
      return reply(out, 200, headers);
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

// ---- phone alerts list (Thomas, 2026-12-07: "have the worker send the notification ... they don't have to send the code to me")
// A code (made on the phone by alerts.html) holds that phone's push address and the signing key for it. The page saves it
// here; the runs fetch the list with the PUSH_KEY secret and send the alerts (scripts/push_alert.py).
async function sha(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32); }
function decodeCode(code) {
  if (!/^gg1\.[A-Za-z0-9_-]{40,4000}$/.test(code || '')) return null;
  try { const j = JSON.parse(atob(code.slice(4).replace(/-/g, '+').replace(/_/g, '/'))); return j && /^https:\/\//.test(j.e) && j.d && j.k && j.a && j.p ? j : null; } catch (e) { return null; }
}
async function pushRoute(req, env, headers, ok, path) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (!env.ODDS_KV) return reply({ error: 'The Worker has no ODDS_KV storage binding yet.' }, 500, headers);
  const keyOk = env.PUSH_KEY && req.headers.get('X-Push-Key') === env.PUSH_KEY;
  if (path === '/push/list') {
    if (!keyOk) return reply({ error: 'Needs the X-Push-Key header (secret PUSH_KEY).' }, 403, headers);
    const codes = [];
    let cursor;
    do {
      const l = await env.ODDS_KV.list({ prefix: 'push:', cursor });
      for (const k of l.keys) { const c = await env.ODDS_KV.get(k.name); if (c) codes.push(c); }
      cursor = l.list_complete ? null : l.cursor;
    } while (cursor);
    return reply({ codes }, 200, headers);
  }
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405, headers);
  const body = (await req.text()).trim().slice(0, 20000);
  if (path === '/push/gone') {
    if (!keyOk) return reply({ error: 'Needs the X-Push-Key header (secret PUSH_KEY).' }, 403, headers);
    let n = 0;
    for (const e of body.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 200)) { await env.ODDS_KV.delete('push:' + await sha(e)); n += 1; }
    return reply({ ok: true, removed: n }, 200, headers);
  }
  if (!ok) return reply({ error: `This site (${req.headers.get('Origin') || 'no origin'}) is not in the Worker's ALLOWED_ORIGINS setting.` }, 403, headers);
  const j = decodeCode(body);
  if (!j) return reply({ error: 'That is not an alert code.' }, 400, headers);
  const k = 'push:' + await sha(j.e);
  if (path === '/push/unsubscribe') { await env.ODDS_KV.delete(k); return reply({ ok: true }, 200, headers); }
  if (path === '/push/subscribe') {
    if (!(await env.ODDS_KV.get(k))) {
      const l = await env.ODDS_KV.list({ prefix: 'push:', limit: 1000 });
      if (l.keys.length >= 1000 && l.list_complete === false) return reply({ error: 'The alerts list is full.' }, 429, headers);
    }
    await env.ODDS_KV.put(k, body);
    return reply({ ok: true }, 200, headers);
  }
  return reply({ error: 'Unknown alerts route.' }, 404, headers);
}

// Parlays tab slips re-picked in the browser after a Refresh odds (Thomas, 2026-12-24), kept for the record
async function sugRoute(req, env, headers, ok, path) {
  if (!ok) return reply({ error: `This site (${req.headers.get('Origin') || 'no origin'}) is not in the Worker's ALLOWED_ORIGINS setting.` }, 403, headers);
  if (!env.ODDS_KV) return reply({ error: 'The Worker has no ODDS_KV storage binding yet.' }, 500, headers);
  const parts = path.split('/').filter(Boolean), sp = parts[1];
  if (!SPORTS[sp]) return reply({ error: 'Unknown sport.' }, 404, headers);
  if (parts[2] === 'list' && req.method === 'GET') {
    const logs = []; let cursor;
    do {
      const l = await env.ODDS_KV.list({ prefix: `sug:${sp}:`, cursor });
      for (const k of l.keys) { const v = await env.ODDS_KV.get(k.name, 'json'); if (v) logs.push(v); }
      cursor = l.list_complete ? null : l.cursor;
    } while (cursor && logs.length < 500);
    return reply({ logs }, 200, headers);
  }
  if (parts.length !== 2 || req.method !== 'POST') return reply({ error: 'POST only' }, 405, headers);
  const text = await req.text();
  if (text.length > 200000) return reply({ error: 'Too big.' }, 413, headers);
  let b; try { b = JSON.parse(text); } catch (e) { return reply({ error: 'Not JSON.' }, 400, headers); }
  const dayOk = sp === 'nfl' ? /^\d{4}_wk\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/;
  if (!b || !dayOk.test(String(b.day || '')) || !Array.isArray(b.games) || !b.games.length || b.games.length > 20 || !b.modes || typeof b.modes !== 'object' || !b.starts || typeof b.starts !== 'object')
    return reply({ error: 'Bad body.' }, 400, headers);
  // only right after a real refresh: every game it names was pulled (by anyone) in the last 30 minutes
  for (const gid of b.games) {
    if (!/^[0-9a-f]{32}$/.test(String(gid))) return reply({ error: 'Unknown game.' }, 400, headers);
    const s = await env.ODDS_KV.get(`odds:${sp}:${gid}`, 'json');
    if (!s || Date.now() - s.at > 30 * 60e3) return reply({ error: 'No fresh Refresh odds pull for this game.' }, 409, headers);
  }
  const body = JSON.stringify({ day: b.day, starts: b.starts, modes: b.modes });
  const hash = await sha(body), lk = `sug:last:${sp}`;
  if ((await env.ODDS_KV.get(lk)) === hash) return reply({ ok: true, note: 'Same slips as the last save.' }, 200, headers);
  const at = Date.now();
  await env.ODDS_KV.put(`sug:${sp}:${new Date(at).toISOString()}`, JSON.stringify({ at, day: b.day, games: b.games, starts: b.starts, modes: b.modes }), { expirationTtl: 14 * 86400 });
  await env.ODDS_KV.put(lk, hash, { expirationTtl: 14 * 86400 });
  return reply({ ok: true, at }, 200, headers);
}
