// Live odds (Thomas, 2026-11-23). The boards only move on scheduled odds pulls; the "↻ Live odds" button asks the live-odds
// Worker (worker/odds-refresh.js, address in live-config.js) for one game's current Fanatics, DraftKings and FanDuel odds.
// The Worker shares each pull with everyone for 10 minutes (0 credits) and stops at a daily credit cap, so a tap costs at most
// one game's pull (~12 credits) and usually nothing. The answer is saved in this browser until that game kicks off or the board
// is rebuilt; each page applies it to its own legs (board/app.js applyLive).
(function () {
  const KEY = (sport) => 'live-odds-' + sport;
  const read = (sport) => { try { return JSON.parse(localStorage.getItem(KEY(sport)) || '{}') || {}; } catch (e) { return {}; } };
  const write = (sport, v) => { try { localStorage.setItem(KEY(sport), JSON.stringify(v)); } catch (e) { /* storage full or blocked: this visit only */ } };
  const ST = {};
  const base = () => String(window.GG_ODDS_WORKER || '').replace(/\/+$/, '');
  window.GGLive = {
    on: () => !!base(),
    // saved answers for this board (stamp = the board's own build stamp; a rebuilt board drops them), by event id
    saved(sport, stamp) {
      const s = read(sport); if (s.stamp !== stamp) { write(sport, { stamp, games: {} }); return {}; }
      return s.games || {};
    },
    // fetch one game; resolves { data } or { error }
    async pull(sport, stamp, eventId) {
      if (!base()) return { error: 'Live odds are not set up yet.' };
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const t = ctl ? setTimeout(() => ctl.abort(), 20000) : null;
      try {
        const r = await fetch(`${base()}/${sport}/${encodeURIComponent(eventId)}`, { signal: ctl ? ctl.signal : undefined, cache: 'no-store' });
        let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
        if (!r.ok || !j || j.error) return { error: (j && j.error) || `The live odds service said ${r.status}.` };
        const s = read(sport); const games = s.stamp === stamp ? s.games || {} : {};
        games[eventId] = j; write(sport, { stamp, games });
        return { data: j };
      } catch (e) {
        return { error: e && e.name === 'AbortError' ? 'The live odds service took too long. Try again in a minute.' : 'Couldn\'t reach the live odds service. Check your connection.' };
      } finally { if (t) clearTimeout(t); }
    },
    // the Worker's budget (0 credits): { spent, cap, remaining, floor, cacheMinutes, game: { at, free } }; kept 30 s per game
    async status(sport, eventId) {
      if (!base()) return null;
      const k = sport + ':' + eventId, c = ST[k];
      if (c && Date.now() - c.t < 30000) return c.v;
      try {
        const r = await fetch(`${base()}/status?${sport}=${encodeURIComponent(eventId)}`, { cache: 'no-store' });
        let v = null; try { v = await r.json(); } catch (e) { /* not JSON */ }
        if (!r.ok) v = { error: (v && v.error) || `The live odds service said ${r.status}.` };
        ST[k] = { t: Date.now(), v }; return v;
      } catch (e) { return { error: 'Couldn\'t reach the live odds service.' }; }
    },
    ago(at) {
      const m = Math.max(0, Math.round((Date.now() - at) / 60000));
      return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
    },
  };
})();
