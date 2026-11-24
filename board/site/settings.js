// My settings (Thomas, 2026-11-23): each user's own betting settings, read by every board's parlay builder.
// Saved on this device (localStorage 'gg-settings'); when the user signs in with Google on settings.html they are also saved
// to their account (Firestore settings/{uid}, firestore.rules) and follow them to other phones and computers.
// Nothing here changes the logged suggestions or the Model record: those are graded on the boards' own rules.
// With no settings saved, every page behaves exactly as before (all checks below pass every leg).
// Also keeps "My record": the slips the user saves in any builder, graded from ESPN box scores (head.html liveCheck).
(function () {
  const KEY = 'gg-settings', SLIPS = 'gg-my-slips', CLOUD = 'gg-cloud';
  const PAGES = [['nfl', 'NFL', 'index.html'], ['cfb', 'College', 'cfb.html'], ['nhl', 'NHL', 'nhl.html'], ['tennis', 'Tennis', 'tennis.html'], ['bank', 'Bank Builder', 'bank.html'], ['friends', 'Friends', 'friends.html']];
  const DEF = { book: 'Fanatics', mode: '', maxJuice: null, minP: null, legs: null, unit: 10, bank: 10, hideSports: [], hideMkts: [], pins: [], hides: [], alerts: ['nfl', 'nhl'], track: true, at: 0 };
  const MKT_NAMES = { td: 'anytime TDs', alt: 'alt lines', under: 'Unders', props: 'player props', game: 'game lines' };
  const rd = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };
  const put = (k, v) => { try { if (v == null || v === '') localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (e) {} };
  const clean = (s) => {
    const o = Object.assign({}, DEF, s || {});
    for (const k of ['hideSports', 'hideMkts', 'pins', 'hides', 'alerts']) o[k] = Array.isArray(o[k]) ? o[k].map(String).filter(Boolean).slice(0, 60) : DEF[k].slice();
    o.unit = Math.max(1, Math.min(100000, Number(o.unit) || 10)); o.bank = Math.max(1, Math.min(100000, Number(o.bank) || 10));
    o.maxJuice = o.maxJuice == null || o.maxJuice === '' ? null : -Math.abs(Number(o.maxJuice)) || null;
    o.minP = o.minP == null || o.minP === '' ? null : Math.max(0, Math.min(0.95, Number(o.minP))) || null;
    o.legs = o.legs == null || o.legs === '' ? null : Math.max(1, Math.min(12, Math.round(Number(o.legs)))) || null;
    if (!['Fanatics', 'DraftKings', 'FanDuel'].includes(o.book)) o.book = 'Fanatics';
    if (!['', 'value', 'likely'].includes(o.mode)) o.mode = '';
    o.track = o.track !== false;
    return o;
  };
  let S = clean(rd(KEY, {}));

  // The boards keep their own choices (Book, Build for, Legs) in their own keys; a new setting replaces them so each board opens
  // with it, and the board's own buttons still work for that visit.
  const MODE_KEYS = ['props-mode', 'nhl-mode', 'cfb-mode', 'tennis-mode'], LEG_KEYS = ['props-legs', 'nhl-legs', 'cfb-legs', 'tennis-legs'];
  function applyKeys(a, b) {
    if (a.book !== b.book) put('props-book', b.book);
    if (a.mode !== b.mode) MODE_KEYS.forEach((k) => put(k, b.mode || null));
    if (a.legs !== b.legs) LEG_KEYS.forEach((k) => put(k, b.legs || null));
    if (a.bank !== b.bank) put('bank-stake', b.bank);
    if (a.hideSports.join() !== b.hideSports.join()) {
      const lg = ['NFL', 'CFB', 'NHL'].filter((x) => !b.hideSports.includes(x.toLowerCase()));
      put('bank-leagues', lg.length ? JSON.stringify(lg) : null);
    }
  }
  function save(patch, fromCloud) {
    const prev = S, next = clean(Object.assign({}, S, patch));
    if (!fromCloud) next.at = Date.now();
    applyKeys(prev, next); S = next; wr(KEY, S);
    if (!fromCloud) cloudPush();
    return S;
  }

  // ---- legs ----
  const GAME_KINDS = /^(Game|Moneyline|Spread|Total|Puck line|Winner)$/;
  function feat(l) {
    const label = String(l.label || ''), kind = String(l.kind || '');
    const game = GAME_KINDS.test(kind);
    return {
      alt: !!l.alt || kind === 'Milestone' || /^Alt /.test(kind), game, prop: !game,
      td: kind === 'TD' || /anytime TD/i.test(label),
      under: (l.sl || l.side) === 'Under' || /^Under\b/.test(label),
      text: [l.who, l.team, l.game, label, l.sub, l.gt].filter(Boolean).join(' ').toLowerCase(),
    };
  }
  // a short entry (BUF, NJD) must match a whole word, so "BUF" doesn't catch "Buffalo"-less labels by accident; longer ones match anywhere
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const RX = {};
  const hit = (text, e) => { const k = String(e).toLowerCase().trim(); if (!k) return false;
    if (k.length <= 4) return (RX[k] = RX[k] || new RegExp('(^|[^a-z0-9])' + esc(k) + '($|[^a-z0-9])')).test(text);
    return text.includes(k); };
  function shown(l) {
    if (!S.hideMkts.length && !S.hides.length) return true;
    const f = feat(l);
    if (S.hideMkts.some((m) => f[m])) return false;
    return !S.hides.some((e) => hit(f.text, e));
  }
  const price = (l) => (l.price != null ? Number(l.price) : null);
  function juiceOk(l) { const p = price(l); return S.maxJuice == null || p == null || p > 0 || p >= S.maxJuice; }
  function ok(l) { return shown(l) && juiceOk(l) && (S.minP == null || !(l.p < S.minP)); }
  const pinned = (l) => S.pins.length > 0 && S.pins.some((e) => hit(feat(l).text, e));
  function pin(xs) { if (!S.pins.length) return xs; const a = [], b = []; for (const x of xs) (pinned(x) ? a : b).push(x); return a.concat(b); }
  function noteText(sport) {
    const t = [];
    if (S.maxJuice != null && sport !== 'bank') t.push(`no leg shorter than ${S.maxJuice}`);
    if (S.minP != null && sport !== 'bank') t.push(`legs ${Math.round(S.minP * 100)}%+ to hit`);
    if (S.hideMkts.length) t.push('no ' + S.hideMkts.map((m) => MKT_NAMES[m] || m).join(', '));
    if (S.hides.length) t.push('hiding ' + S.hides.join(', '));
    if (S.pins.length) t.push(S.pins.join(', ') + ' first');
    return t.length ? 'Your settings: ' + t.join(' · ') + '.' : '';
  }
  function noteEl(sport) {
    const t = noteText(sport); if (!t) return null;
    const p = document.createElement('p'); p.className = 'gg-note'; p.append(t + ' ');
    const a = document.createElement('a'); a.href = 'settings.html'; a.textContent = 'Change'; p.append(a);
    return p;
  }

  // ---- My record: slips saved in the builders ----
  const etDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : null);
  const num = (s) => { const m = String(s || '').match(/[+-]?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
  const lastNum = (s) => { const m = String(s || '').match(/[+-]?\d+(\.\d+)?/g); return m ? Number(m[m.length - 1]) : null; };
  const home = (game) => String(game || '').split(' @ ')[1];
  // how head.html liveCheck finds a leg's result on ESPN: [event, market, stat, side, line, player, NFL week / NHL position]
  // (same as nflmodel/record.py grade_x and calib.py csv_x). null = ESPN can't grade it here; the user marks it on My record.
  function nflX(l, season, week) {
    const cw = /~(\d+)$/.exec(String(l.id)); if (cw) week = Number(cw[1]);   // a game kept from last week (nflmodel/carryover.py)
    const id = String(l.oid || l.id).replace(/~\d+$/, ''), [away, hm] = String(l.game).split(' @ '), wk = [season, week, away, hm];
    let m = /^g-(\d{4}_\d{2}_[A-Z]+_[A-Z]+)-(ml|sp|tot)-([A-Za-z]+)(?:-(-?[\d.]+))?$/.exec(id);
    if (m) { const [, , mk, side, pt] = m; return [null, mk, null, mk === 'tot' ? side : side === hm ? 'home' : 'away', pt && mk !== 'ml' ? Number(pt) : null, null, wk]; }
    const who = l.who || null; if (!who) return null;
    if (id.startsWith('t-')) return [null, 'stat', 'td', 'Over', 0.5, who, wk];
    const ST = { Rush: 'rush', Rec: 'rec', Recs: 'recs', Pass: 'pass' };
    if ((m = /^y-(.+)-(Rush|Rec|Recs|Pass)-(Over|Under)-(-?[\d.]+)$/.exec(id))) return [null, 'stat', ST[m[2]], m[3], Number(m[4]), who, wk];
    if ((m = /^m-(.+)-(Rush|Rec|Recs|Pass)-(\d+)$/.exec(id))) return [null, 'stat', ST[m[2]], 'Over', Number(m[3]) - 0.5, who, wk];
    return null;
  }
  function lineX(l, name, pos) {   // NHL and college football legs (fields from scripts/nhl_board.py, cfb_board.py)
    const ev = l.gid != null ? String(Math.abs(Number(l.gid))) : null; if (!ev) return null;
    const mk = { moneyline: 'ml', spread: 'sp', puckline: 'sp', total: 'tot' }[l.market];
    if (mk) { const sd = mk === 'tot' || l.side === 'home' || l.side === 'away' ? l.side : l.side === home(l.game) ? 'home' : 'away';
      return [ev, mk, null, sd, mk === 'ml' ? null : l.line != null ? Number(l.line) : null, null, null]; }
    if (!['sog', 'saves'].includes(l.market) || l.line == null || !name) return null;   // the only NHL stats liveCheck reads
    return [ev, 'stat', l.market, l.side, Number(l.line), name, l.market === 'saves' ? 'G' : pos || null];
  }
  // Bank Builder legs carry less: NFL ones by id and week, NHL/college game lines by id and label
  function bankX(l) {
    if (l.sport === 'NFL') { const m = /^(\d{4})_wk(\d{2})/.exec(l.day || ''); return m ? nflX(Object.assign({ who: (/^(.*?)\s(?:Over|Under|[\d.]+\+|anytime)/.exec(l.label) || [])[1] }, l), +m[1], +m[2]) : null; }
    const m = /^(-?\d+)-(ml|pl|sp|to)-(.+)$/.exec(String(l.id)); if (!m) return null;
    const mk = { ml: 'moneyline', pl: 'puckline', sp: 'spread', to: 'total' }[m[2]];
    return lineX({ gid: m[1], market: mk, side: m[3], game: l.game, line: mk === 'moneyline' ? null : lastNum(l.label) }, null, null);
  }
  const loadSlips = () => { const v = rd(SLIPS, []); return Array.isArray(v) ? v : []; };
  const saveSlips = (xs, quiet) => { wr(SLIPS, xs.slice(-300)); if (!quiet) cloudPush(); };
  // o: { title, day, price (american), p, book, name(l), start(l) -> ISO, x(l) -> lookup or null, league(l) -> 'nfl'|'nhl'|'cfb'|'tennis' }
  function track(sport, legs, o) {
    if (!S.track || !legs || !legs.length) return null;
    const xs = loadSlips(), key = sport + '|' + legs.map((l) => l.id).sort().join(',');
    if (xs.some((s) => s.key === key)) return null;
    const s = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), key, sport, at: Date.now(), title: String(o.title || '').slice(0, 60),
      stake: S.unit, price: Math.round(o.price), p: Math.round((o.p || 0) * 10000) / 10000, book: o.book || null, res: null,
      legs: legs.map((l) => { const st = o.start ? o.start(l) : l.start, lg = o.league ? o.league(l) : sport;
        return { k: `${lg}|${o.day || etDay(st)}|${l.id}`, lg, label: String(o.name ? o.name(l) : l.label).slice(0, 90), game: l.game || '', price: Math.round(Number(l.price)), p: Math.round((l.p || 0) * 10000) / 10000,
          start: st || null, d: etDay(st), x: o.x ? o.x(l) : null }; }) };
    xs.push(s); saveSlips(xs);
    return s;
  }

  // ---- account sync (only after the user signed in on settings.html) ----
  const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
  let FB = null;
  async function firebase() {
    if (FB) return FB;
    if (!window.GG_FIREBASE) await new Promise((ok) => { const s = document.createElement('script'); s.src = 'firebase-config.js'; s.onload = ok; s.onerror = ok; document.head.append(s); });
    const cfg = window.GG_FIREBASE; if (!cfg || !cfg.apiKey) return null;
    const [A, Au, Fs] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]);
    const app = A.getApps().length ? A.getApp() : A.initializeApp(cfg);
    FB = { ...Au, ...Fs, auth: Au.getAuth(app), db: cfg.databaseId ? Fs.getFirestore(app, cfg.databaseId) : Fs.getFirestore(app) };
    return FB;
  }
  const userOnce = (F) => new Promise((ok) => { const off = F.onAuthStateChanged(F.auth, (u) => { off(); ok(u); }); });
  function mergeSlips(a, b, gone) {
    const by = {}; for (const s of a.concat(b)) { const o = by[s.id]; if (!o || (s.edited || 0) > (o.edited || 0)) by[s.id] = s; }
    return Object.values(by).filter((s) => !gone.includes(s.id)).sort((x, y) => x.at - y.at).slice(-300);
  }
  let pushT = null;
  function cloudPush() {
    if (!rd(CLOUD, null)) return;
    clearTimeout(pushT); pushT = setTimeout(() => sync(true).catch((e) => console.warn('settings sync', e)), 600);
  }
  // pull the account's copy and merge: newer settings win, slips are combined. Returns 'reload' when this page should reopen.
  async function sync(pushOnly) {
    const F = await firebase(); if (!F) return 'off';
    const u = F.auth.currentUser || await userOnce(F); if (!u) return 'signed-out';
    const ref = F.doc(F.db, 'settings', u.uid);
    const gone = rd('gg-my-gone', []);
    let R = null; if (!pushOnly) { const snap = await F.getDoc(ref); R = snap.exists() ? snap.data() : null; }
    let reload = false;
    if (R && R.s && (R.s.at || 0) > S.at) { const before = JSON.stringify(S); save(R.s, true); reload = JSON.stringify(S) !== before; }
    const allGone = [...new Set(gone.concat((R && R.gone) || []))].slice(-500); wr('gg-my-gone', allGone);
    const slips = mergeSlips(loadSlips(), (R && R.slips) || [], allGone); saveSlips(slips, true);
    await F.setDoc(ref, { s: S, slips, gone: allGone, updated: F.serverTimestamp() });
    return reload ? 'reload' : 'ok';
  }
  function bgSync() {
    if (!rd(CLOUD, null) || /friends\.html$/.test(location.pathname) || /settings\.html$/.test(location.pathname)) return;
    sync().then((r) => {
      if (r !== 'reload') return;
      try { if (sessionStorage.getItem('gg-synced')) return; sessionStorage.setItem('gg-synced', '1'); } catch (e) { return; }
      location.reload();
    }).catch((e) => console.warn('settings sync', e));
  }

  // hidden sports leave the sport switch (the page you're on always stays)
  if (S.hideSports.length) {
    const css = PAGES.filter(([k]) => S.hideSports.includes(k)).map(([, , h]) => `.sportnav a[href="${h}"]:not([aria-current="page"])`).join(',');
    const st = document.createElement('style'); st.textContent = css + '{display:none}'; document.head.append(st);
  }
  const st2 = document.createElement('style');
  st2.textContent = '.gg-note{margin:6px 14px 0;font-size:13px;color:var(--muted,#5d6b61)}.gg-note a{color:var(--turf,#1f6b3a);font-weight:600}';
  document.head.append(st2);
  addEventListener('load', () => setTimeout(bgSync, 1500));

  // Your book on the boards that are built at one book (NHL, tennis; Thomas 2026-11-23). Each leg carries every book's price and
  // betslip id (l.offers, l.ids, from the board scripts); legs your book offers are re-priced there: its price, the market's chance
  // from its two prices (margin removed; one-sided bets keep the board's margin), blended with the model at the leg's own weight,
  // edge and EV in points. Legs your book doesn't offer keep the board's book and get a flag, so suggestions leave them out.
  // Only once you've saved settings, so nobody's board changes by default. Returns the book used, or null (board's book).
  function rebook(legs, roots) {
    const UB = S.at ? S.book : null; if (!UB || !legs || !legs.some((l) => l.offers && l.offers[UB] != null && l.book !== UB)) return null;
    const dec = (a) => (a > 0 ? 1 + a / 100 : 1 + 100 / -a), imp = (a) => 1 / dec(a), r4 = (v) => Math.round(v * 1e4) / 1e4;
    const two = (l, x) => x !== l && !x.alt && !l.alt && x.gid === l.gid && x.market === l.market && x.side !== l.side && String(x.pid ?? '') === String(l.pid ?? '')
      && (x.line == null || l.line == null || Math.abs(x.line) === Math.abs(l.line)) && x.offers && x.offers[UB] != null;
    const BY = {};
    for (const l of legs) {
      // a line the board's book doesn't list, kept at the fallback book (NHL, 2026-11-24): fine for a user whose book that is
      if (l.fb && l.book === UB) l.flags = (l.flags || []).filter((f) => !/^No .* line: priced at /.test(f));
      if (!l.offers || l.book === UB) { BY[l.id] = l; continue; }
      if (l.offers[UB] == null) { l.flags = (l.flags || []).concat([`no ${UB} price`]); BY[l.id] = l; continue; }
      const px = l.offers[UB], sib = legs.find((x) => two(l, x));
      if (l.pb != null && l.pm != null) {
        let w = Math.abs(l.pm - l.pb) > 1e-6 ? (l.p - l.pb) / (l.pm - l.pb) : 0.5; w = Math.min(1, Math.max(0, w));
        let pb;
        if (sib) pb = imp(px) / (imp(px) + imp(sib.offers[UB]));
        else { let m = imp(l.price) / l.pb; if (!(m >= 1 && m < 1.3)) m = 1.045; pb = Math.min(0.995, Math.max(0.005, imp(px) / m)); }
        l.pb = r4(pb); l.p = r4(w * l.pm + (1 - w) * pb);
      }
      l.price = px; l.book = UB; l.edge = Math.round((l.p - imp(px)) * 1000) / 10; l.ev = Math.round((l.p * dec(px) - 1) * 1000) / 10;
      const id = (l.ids || {})[UB] || null;
      l.sid = UB === 'DraftKings' ? id : null; l.fx = UB === 'Fanatics' ? id : null; l.fd = UB === 'FanDuel' ? id : null;
      BY[l.id] = l;
    }
    // the page's tables keep copies of leg prices ({ id, price, p, edge, ev }): bring them along
    const walk = (o, d) => { if (!o || typeof o !== 'object' || d > 6) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
      const L = o.id != null && 'price' in o && BY[o.id]; if (L && L !== o) ['price', 'p', 'edge', 'ev'].forEach((k) => { if (k in o) o[k] = L[k]; });
      for (const k in o) if (o[k] && typeof o[k] === 'object') walk(o[k], d + 1); };
    (roots || []).forEach((r) => walk(r, 0));
    return UB;
  }

  window.GGS = {
    get: () => Object.assign({}, S), set: (p) => save(p), reset: () => save(Object.assign({}, DEF)), DEF, PAGES, MKT_NAMES,
    ok, shown, pin, pinned, juiceOk, note: noteText, noteEl, unit: () => S.unit, bank: () => S.bank, mode: () => S.mode, book: () => S.book,
    track, slips: loadSlips, saveSlips, removeSlip: (id) => { wr('gg-my-gone', rd('gg-my-gone', []).concat([id]).slice(-500)); saveSlips(loadSlips().filter((s) => s.id !== id)); },
    x: { nfl: nflX, line: lineX, bank: bankX }, etDay, rebook, firebase, sync, cloudOn: (on) => put(CLOUD, on ? '1' : null), cloud: () => !!rd(CLOUD, null),
  };
})();
