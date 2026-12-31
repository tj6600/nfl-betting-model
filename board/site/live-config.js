// Address of the live-odds Cloudflare Worker (worker/odds-refresh.js, setup in docs/odds-refresh-setup.md). Empty = the board
// hides its "Live odds" button. This is only a web address: the Odds API key stays inside the Worker.
window.GG_ODDS_WORKER = 'https://gooner-odds.thomasjoyce6600.workers.dev';

// Address of the "Ask why" Cloudflare Worker (worker/ask.js, setup in docs/ask-setup.md). Empty = the board hides its Ask buttons.
// Only a web address: the Anthropic API key stays inside the Worker.
window.GG_ASK_WORKER = '';
