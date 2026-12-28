// Runs before first paint. The same version and values gate the analytics
// response headers in worker/index.js. Never persist an implicit choice.
(() => {
  const secure = location.protocol === 'https:';
  const key = secure ? '__Host-lynxdb-consent' : 'lynxdb-consent';
  const permitsAnalytics = value => value === 'analytics' || value === 'all';

  function choice() {
    try {
      const prefix = key + '=v1-';
      const value = document.cookie.split('; ').find(s => s.startsWith(prefix))?.slice(prefix.length);
      if (['all', 'none', 'theme', 'analytics'].includes(value)) return value;
    } catch { /* Storage is disabled. */ }
    return null;
  }

  // Older versions saved the optional light or dark preference in this key.
  try { localStorage.removeItem('lynxdb-theme'); } catch { /* Storage is disabled. */ }
  const analyticsOnLoad = permitsAnalytics(choice());

  document.addEventListener('DOMContentLoaded', () => {
    const panel = document.createElement('aside');
    panel.className = 'privacy-notice';
    panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'privacy-heading');
    panel.innerHTML = `
      <h2 id="privacy-heading" tabindex="-1">Cookies and privacy</h2>
      <p>One cookie saves your choice for 180 days. May we use Cloudflare Web Analytics to measure page views and load times? <a href="/cookies/">Cookie policy</a></p>
      <div class="privacy-notice__actions">
        <button type="button" data-choice="none">Reject analytics</button>
        <button type="button" data-choice="analytics">Accept analytics</button>
      </div>`;
    document.body.append(panel);
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('lynxdb-privacy') : null;
    let opener;
    function show(button) {
      opener = button;
      const current = choice();
      for (const action of panel.querySelectorAll('[data-choice]')) {
        const selected = current !== null && (action.dataset.choice === 'analytics') === permitsAnalytics(current);
        action.setAttribute('aria-pressed', String(selected));
      }
      panel.hidden = false;
      if (button) panel.querySelector('h2').focus({ preventScroll: true });
    }
    function hide() {
      panel.hidden = true;
      opener?.focus({ preventScroll: true });
      opener = null;
    }
    function sync() {
      if (analyticsOnLoad && !permitsAnalytics(choice())) location.reload();
    }
    function save(value) {
      try {
        document.cookie = key + '=v1-' + value + '; Path=/; Max-Age=15552000; SameSite=Lax' + (secure ? '; Secure' : '');
      } catch { /* If blocked, optional features stay off. */ }
      hide();
      channel?.postMessage('changed');
      sync();
    }
    channel?.addEventListener('message', () => {
      if (choice()) hide();
      sync();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
    for (const button of panel.querySelectorAll('[data-choice]')) {
      button.addEventListener('click', () => save(button.dataset.choice));
    }
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') hide();
    });
    for (const button of document.querySelectorAll('[data-privacy-settings]')) {
      button.hidden = false;
      button.addEventListener('click', () => show(button));
    }
    if (!choice()) show();
  }, { once: true });
})();
