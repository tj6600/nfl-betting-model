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
    // the Parlays tab as re-picked after a Refresh odds (Thomas, 2026-12-24), for the Model record: the Worker keeps it if it
    // holds a fresh pull of the refreshed games, and the next board or grading run saves it as a log (livecache.sug_logs).
    // body: { day, games: [event ids refreshed], starts: {game: ISO kickoff}, modes }. Best effort: resolves { ok } or { error }.
    async saveSug(sport, body) {
      if (!base()) return { error: 'Live odds are not set up yet.' };
      try {
        const r = await fetch(`${base()}/sug/${sport}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' }, cache: 'no-store' });
        let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
        return r.ok && j && !j.error ? j : { error: (j && j.error) || `The live odds service said ${r.status}.` };
      } catch (e) { return { error: 'Couldn\'t reach the live odds service.' }; }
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
    // "Refresh all games" (Thomas, 2026-12-01): what refreshing every listed game costs right now (asking is free). per = credits
    // per fresh game pull (NFL 12 markets, NHL 7). Games anyone pulled in the last 10 minutes are free.
    async estimate(sport, ids, per) {
      const st = await Promise.all(ids.map((id) => this.status(sport, id)));
      const bad = st.find((v) => !v || v.error);
      if (bad) return { error: (bad && bad.error) || 'Couldn\'t reach the live odds service.' };
      if (st.some((v) => !v.game)) return { error: 'This needs the updated live-odds Worker (worker/odds-refresh.js): paste it into Cloudflare and deploy.' };
      const free = ids.filter((id, i) => st[i].game.free), paid = ids.length - free.length;
      const spent = Math.max(...st.map((v) => v.spent)), cap = st[0].cap, left = Math.max(0, cap - spent), rem = st[0].remaining;
      return { free, paid, cost: paid * per, spent, cap, left, fits: Math.floor(left / per), remaining: rem, low: rem != null && rem < st[0].floor };
    },
    // the "Refresh all games" button with its confirm step. games: [[name, event id], ...] in kickoff order; go(names, button, out)
    // pulls them (the board's own liveRefresh, which reloads the page). Nothing is pulled until "Yes" is tapped.
    allControl(sport, games, per, go) {
      const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
      const box = mk('span', 'np-all'), say = mk('span', 'dim np-say');
      const b = mk('button', null, `↻ Refresh all ${games.length} games`); b.type = 'button';
      box.append(b, say);
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Checking the cost…'; say.textContent = '';
        const e = await this.estimate(sport, games.map((g) => g[1]), per);
        b.disabled = false; b.textContent = `↻ Refresh all ${games.length} games`;
        if (e.error) { say.textContent = e.error; return; }
        const nFree = e.free.length;
        if (e.low && e.paid) { say.textContent = 'Live odds are paused: the odds account is saving its credits for the scheduled pulls.'; return; }
        let t = e.paid ? `Refresh all ${games.length} games for up to ${e.cost} credits` : `Refresh all ${games.length} games for 0 credits`;
        t += nFree ? ` (${nFree} ${nFree === 1 ? 'is' : 'are'} free: pulled in the last 10 minutes).` : '.';
        t += ` Today: ${e.spent} of ${e.cap} live-odds credits used, ${e.left} left.`;
        if (e.paid > e.fits) t += e.fits ? ` Only about ${e.fits} of the ${e.paid} paid games fit in today's credits; the rest keep their last odds.` : ' Today\'s credits are used up, so only the free games would refresh.';
        if (e.remaining != null) t += ` Odds account: ${Number(e.remaining).toLocaleString()} credits left this month.`;
        say.textContent = t;
        if (!nFree && !e.fits) return;
        const yes = mk('button', 'np-yes', e.paid && e.fits ? `Yes, spend up to ${Math.min(e.paid, e.fits) * per} credits` : 'Yes, refresh'); yes.type = 'button';
        const no = mk('button', null, 'Cancel'); no.type = 'button';
        const row = mk('span', 'np-ok'); row.append(yes, no); box.append(row);
        b.hidden = true;
        no.onclick = () => { row.remove(); say.textContent = ''; b.hidden = false; };
        // free games first, so they still refresh if today's credits run out part way
        const order = [...games.filter((g) => e.free.includes(g[1])), ...games.filter((g) => !e.free.includes(g[1]))].map((g) => g[0]);
        yes.onclick = async () => { no.disabled = true; await go(order, yes, say); yes.textContent = 'Try again'; no.disabled = false; };
      };
      return box;
    },
    ago(at) {
      const m = Math.max(0, Math.round((Date.now() - at) / 60000));
      return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
    },
  };
})();
