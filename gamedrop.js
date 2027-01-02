// Game picker as a dropdown (Thomas, 2026-12-04): the strip of game cards (#games) folds into one row that shows
// the chosen game; tapping it opens the full list. Every board page builds #games itself (renderGames), so this
// only wraps it and follows the page's own aria-pressed state. Pages without #games are left alone.
(() => {
  const css = `
.gd { position: relative; }
.gd-btn { width: 100%; display: flex; align-items: center; gap: 10px; padding: 6px 12px 6px 6px; border: 1px solid var(--line); border-radius: var(--r);
  background: var(--panel); color: var(--ink); font: inherit; cursor: pointer; text-align: left; min-height: 52px; }
.gd-btn:hover { border-color: var(--muted); }
.gd-face { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 10px; }
.gd-face .tband { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 6px 10px; min-height: 34px;
  background: linear-gradient(105deg, var(--ca) 0 calc(50% - 1px), var(--mu-div) calc(50% - 1px) calc(50% + 1px), var(--ch) calc(50% + 1px)); }
.gd-face .tband .a, .gd-face .tband .h { font: 700 17px/1 var(--display); letter-spacing: .04em; white-space: nowrap; }
.gd-face .tband .a { color: var(--cat); } .gd-face .tband .h { color: var(--cht); }
.gd-face .tband { flex: 0 0 150px; border-radius: 7px; }
.gd-face .m { font-family: var(--display); font-weight: 700; font-size: 18px; letter-spacing: .02em; padding-left: 6px; }
.gd-face .tx { display: flex; flex-direction: column; gap: 1px; min-width: 0; font-size: 12px; color: var(--muted); }
.gd-face .tx .wxbad { color: var(--gold); font-weight: 600; }
.gd-face.gd-many { gap: 6px; flex-wrap: wrap; }
.gd-face.gd-many .tband { flex: 0 0 auto; min-height: 26px; padding: 4px 8px; gap: 10px; }
.gd-face.gd-many .tband .a, .gd-face.gd-many .tband .h { font-size: 13px; }
.gd-face.gd-many > b { font: 700 13px var(--display); padding: 4px 8px; border: 1px solid var(--line); border-radius: 7px; }
.gd-done { display: none; }
.gd.open > #games[data-multi] ~ .gd-done { display: block; width: 100%; margin-top: 6px; min-height: 44px; border: 0; border-radius: var(--r); background: var(--ink); color: var(--bg); font: 600 15px var(--body); cursor: pointer; }
.gd-more { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: var(--turf); white-space: nowrap; }
.gd-more i { font-style: normal; display: inline-block; transition: transform .15s; }
.gd.open .gd-more i { transform: rotate(180deg); }
.gd:not(.open) > #games { display: none; }
.gd.open > #games { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; padding: 6px; overflow: visible;
  border: 1px solid var(--line); border-radius: var(--r); background: var(--panel); max-height: 70vh; overflow-y: auto; }
.gd.open > #games .game { flex-direction: row; align-items: center; gap: 10px; width: 100%; min-width: 0; padding: 4px; border: 1px solid transparent; box-shadow: none; }
.gd.open > #games .game[aria-pressed="true"] { border-color: var(--turf); background: var(--turf-soft); }
.gd.open > #games .game.tg .tband { flex: 0 0 150px; border-radius: 7px; }
.gd.open > #games .game .t { padding: 0; font-size: 12px; }
.gd.open > #games .game:not(.tg) .m { flex: 0 0 150px; padding-left: 6px; font-size: 17px; }
.gd.open > #games .game .t + .t::before { content: '· '; }
.gd.open > #games .game .tband + .t, .gd.open > #games .game .m + .t, .gd-face .tx > :first-child { white-space: nowrap; }
@media (max-width: 640px) { .gd-face .tband, .gd.open > #games .game.tg .tband { flex-basis: 128px; } .gd.open > #games .game:not(.tg) .m { flex-basis: 128px; } }
`;
  const init = () => {
    const box = document.getElementById('games');
    if (!box || box.dataset.gd) return;
    box.dataset.gd = '1';
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    const wrap = document.createElement('div'); wrap.className = 'gd';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'gd-btn';
    btn.setAttribute('aria-controls', 'games'); btn.setAttribute('aria-expanded', 'false');
    box.parentNode.insertBefore(wrap, box); wrap.append(btn, box);
    const done = document.createElement('button'); done.type = 'button'; done.className = 'gd-done'; done.textContent = 'Done';
    done.onclick = () => { set(false); btn.focus(); }; wrap.append(done);
    const set = (o) => { wrap.classList.toggle('open', o); btn.setAttribute('aria-expanded', String(o)); };
    btn.onclick = () => set(!wrap.classList.contains('open'));
    // a pick closes the list (the page redraws #games itself); on a page that lets you tick several games (data-multi) it stays open
    // until you tap Done, the button or anywhere else, except that All games still closes it
    box.addEventListener('click', (e) => { const g = e.target.closest('.game'); if (g && (!box.dataset.multi || g === box.querySelector(':scope > .game'))) setTimeout(() => set(false), 0); });
    document.addEventListener('click', (e) => { if (!e.composedPath().includes(wrap) && e.target.isConnected) set(false); });   // a tapped game is redrawn (detached) by the time this runs
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && wrap.classList.contains('open')) { set(false); btn.focus(); } });
    const draw = () => {
      const gs = [...box.querySelectorAll(':scope > .game')];
      // pages that hide the game strip on some tabs (NHL/NBA parlay, record and sim; College and Tennis always) hide it inline:
      // hide the whole dropdown then, or its button would open nothing
      const off = !gs.length || box.style.display === 'none';
      wrap.hidden = off; if (off) { set(false); return; }
      const on = gs.filter((b) => b.getAttribute('aria-pressed') === 'true');
      const isAll = (b) => /^all\b/i.test(b.textContent.trim());
      const n = gs.filter((b) => !isAll(b)).length;
      const more = document.createElement('span'); more.className = 'gd-more';
      const i = document.createElement('i'); i.textContent = '▾'; i.setAttribute('aria-hidden', 'true');
      if (on.length > 1) {   // several games ticked: their color chips side by side
        const face = document.createElement('span'); face.className = 'gd-face gd-many';
        on.slice(0, 4).forEach((b) => { const t = b.querySelector('.tband'), c = t ? t.cloneNode(true) : document.createElement('b'); if (!t) c.textContent = (b.querySelector('.m') || b).textContent.trim(); face.append(c); });
        if (on.length > 4) { const x = document.createElement('span'); x.className = 'tx'; x.textContent = `+${on.length - 4}`; face.append(x); }
        more.append(document.createTextNode(`${on.length} of ${n} games`), i);
        btn.replaceChildren(face, more);
        btn.setAttribute('aria-label', `${on.length} games picked. Change games`);
        return;
      }
      const cur = on[0] || gs[0];
      const face = document.createElement('span'); face.className = 'gd-face';
      const tx = document.createElement('span'); tx.className = 'tx';
      for (const c of cur.children) {
        if (c.classList.contains('tband') || c.classList.contains('m')) face.append(c.cloneNode(true));
        else { const t = c.cloneNode(true); t.className = c.classList.contains('wxbad') ? 'wxbad' : ''; tx.append(t); }
      }
      if (cur.classList.contains('tg')) face.classList.add('tg');
      face.append(tx);
      more.append(document.createTextNode(isAll(cur) ? (box.dataset.multi ? 'Pick games' : 'Pick a game') : `${n} games`), i);
      btn.replaceChildren(face, more);
      btn.setAttribute('aria-label', `Game: ${cur.getAttribute('aria-label') || cur.textContent.trim()}. Change game`);
    };
    new MutationObserver(draw).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'style'] });
    draw();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
