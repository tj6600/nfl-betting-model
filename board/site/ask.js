// "Ask why" (Thomas, 2026-11-25): a chat panel where anyone can ask the AI why a leg or slip was suggested, or how parlays are
// made. The page hands over the numbers it already shows (chance, price, edge, flags, recent games); the Ask Worker
// (worker/ask.js, address in live-config.js) adds a briefing on how the site works and asks Claude, which answers from those
// numbers only. The API key stays in the Worker. While the address is empty, the buttons stay hidden.
(function () {
  const base = () => String(window.GG_ASK_WORKER || '').replace(/\/+$/, '');
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let styled = false;
  function css() {
    if (styled) return; styled = true;
    const s = document.createElement('style');
    s.textContent = `.ask-btn{border:1px dashed var(--line);background:transparent;color:var(--muted);font:600 12px var(--body);border-radius:7px;padding:3px 7px;cursor:pointer;white-space:nowrap;margin-left:6px}
.ask-ov{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;z-index:60}
.ask-pn{background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:var(--r,12px);width:100%;max-width:640px;display:flex;flex-direction:column}
.ask-hd{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:14px 14px 6px}
.ask-hd h2{font-family:var(--display);font-size:22px;margin:0}
.ask-hd .dim{font-size:13px;color:var(--muted)}
.ask-x{border:0;background:none;color:var(--muted);font-size:22px;cursor:pointer;line-height:1;padding:0 2px}
.ask-log{display:flex;flex-direction:column;gap:8px;padding:8px 14px}
.ask-m{padding:9px 11px;border-radius:10px;font-size:14px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
.ask-m.u{align-self:flex-end;background:var(--turf-soft);max-width:85%}
.ask-m.a{align-self:flex-start;border:1px solid var(--line);max-width:100%}
.ask-m.e{align-self:flex-start;color:var(--gold);border:1px solid var(--gold);background:var(--gold-soft)}
.ask-m.w{align-self:flex-start;color:var(--muted);font-style:italic}
.ask-sug{display:flex;flex-wrap:wrap;gap:6px;padding:4px 14px 6px}
.ask-sug button{border:1px solid var(--line);background:transparent;color:var(--ink);border-radius:999px;padding:5px 10px;font:500 13px var(--body);cursor:pointer;text-align:left}
.ask-form{display:flex;gap:8px;padding:8px 14px 4px}
.ask-form textarea{flex:1;min-width:0;resize:vertical;min-height:42px;max-height:160px;font:14px var(--body);color:var(--ink);background:transparent;border:1px solid var(--line);border-radius:8px;padding:8px}
.ask-form button{border:0;background:var(--turf);color:#fff;border-radius:8px;padding:0 14px;font:600 14px var(--body);cursor:pointer}
.ask-form button:disabled{opacity:.5;cursor:default}
.ask-ft{font-size:12px;color:var(--muted);padding:2px 14px 14px}
@media (max-width:600px){.ask-ov{padding:12px 8px}}`;
    document.head.append(s);
  }
  async function call(path, body) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 60000) : null;
    try {
      const r = await fetch(base() + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl && ctl.signal, cache: 'no-store' }
        : { signal: ctl && ctl.signal, cache: 'no-store' });
      let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
      if (!j || j.error || !r.ok) return { error: (j && j.error) || `The Ask service said ${r.status}.` };
      return j;
    } catch (e) { return { error: e && e.name === 'AbortError' ? 'The AI took too long. Try again.' : 'Couldn\'t reach the Ask service.' }; }
    finally { if (t) clearTimeout(t); }
  }
  window.GGAsk = {
    on: () => !!base(),
    // small "? Ask why" button; opts as for open()
    btn(label, opts) {
      css(); const b = mk('button', 'ask-btn', label); b.type = 'button'; b.title = 'Ask the AI about this';
      b.onclick = (ev) => { ev.stopPropagation(); ev.preventDefault(); window.GGAsk.open(typeof opts === 'function' ? opts() : opts); };
      return b;
    },
    // opts: { page, title, sub, context, suggest: [questions], first: question to ask right away }
    open(opts) {
      css(); const prev = document.activeElement, hist = [];
      const ov = mk('div', 'ask-ov'), pn = mk('div', 'ask-pn'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-modal', 'true'); pn.setAttribute('aria-label', opts.title || 'Ask');
      const close = () => { ov.remove(); document.removeEventListener('keydown', esc); if (prev && prev.isConnected) prev.focus(); };
      const esc = (e) => { if (e.key === 'Escape') close(); };
      document.addEventListener('keydown', esc); ov.onclick = (e) => { if (e.target === ov) close(); };
      const hd = mk('div', 'ask-hd'), t = mk('div'); t.append(mk('h2', null, opts.title || 'Ask'), mk('div', 'dim', opts.sub || 'Answers come from the numbers on this page.'));
      const x = mk('button', 'ask-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = close; hd.append(t, x);
      const log = mk('div', 'ask-log'); log.setAttribute('aria-live', 'polite');
      const sug = mk('div', 'ask-sug');
      const form = mk('form', 'ask-form'), ta = mk('textarea'); ta.maxLength = 600; ta.rows = 2; ta.placeholder = 'Ask a question…'; ta.setAttribute('aria-label', 'Your question');
      const send = mk('button', null, 'Send'); send.type = 'submit'; form.append(ta, send);
      const ft = mk('div', 'ask-ft', 'AI answers explain the model and can be wrong. Not betting advice.');
      pn.append(hd, log, sug, form, ft); ov.append(pn); document.body.append(ov);
      const status = () => call('/status').then((s) => { if (s && !s.error && ov.isConnected) ft.textContent = `AI answers explain the model and can be wrong. Not betting advice. ${s.mine} of ${s.perPerson} questions used today.`; });
      status();
      let busy = false;
      async function ask(q) {
        q = String(q || '').trim(); if (!q || busy) return;
        busy = true; send.disabled = true; sug.replaceChildren(); ta.value = '';
        log.append(mk('div', 'ask-m u', q)); const w = mk('div', 'ask-m w', 'Thinking…'); log.append(w); w.scrollIntoView({ block: 'nearest' });
        hist.push({ role: 'user', content: q });
        const r = await call('/ask', { page: opts.page || 'nfl', context: opts.context || {}, messages: hist });
        w.remove();
        if (r.error) { hist.pop(); log.append(mk('div', 'ask-m e', r.error)); }
        else { hist.push({ role: 'assistant', content: r.answer }); const a = mk('div', 'ask-m a', r.answer); log.append(a); a.scrollIntoView({ block: 'nearest' }); if (typeof r.used === 'number') status(); }
        busy = false; send.disabled = false; ta.focus();
      }
      form.onsubmit = (e) => { e.preventDefault(); ask(ta.value); };
      ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(ta.value); } };
      (opts.suggest || []).forEach((q) => { const b = mk('button', null, q); b.type = 'button'; b.onclick = () => ask(q); sug.append(b); });
      if (opts.first) ask(opts.first); else ta.focus();
    },
  };
})();
