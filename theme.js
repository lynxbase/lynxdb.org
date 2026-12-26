// Runs before first paint. The same version and values gate the analytics
// response headers in worker/index.js. Never persist an implicit choice.
(() => {
  const secure = location.protocol === 'https:';
  const key = secure ? '__Host-lynxdb-consent' : 'lynxdb-consent';
  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  const systemTheme = () => prefersDark.matches ? 'dark' : 'light';
  const permitsTheme = value => value === 'theme' || value === 'all';
  const permitsAnalytics = value => value === 'analytics' || value === 'all';

  function choice() {
    try {
      const prefix = key + '=v1-';
      const value = document.cookie.split('; ').find(s => s.startsWith(prefix))?.slice(prefix.length);
      if (['all', 'none', 'theme', 'analytics'].includes(value)) return value;
    } catch { /* Storage is disabled. */ }
    return null;
  }

  function storedTheme(value) {
    try {
      if (!permitsTheme(choice())) {
        localStorage.removeItem('lynxdb-theme');
        return null;
      }
      if (value) localStorage.setItem('lynxdb-theme', value);
      const saved = localStorage.getItem('lynxdb-theme');
      return saved === 'light' || saved === 'dark' ? saved : null;
    } catch { return null; }
  }

  const root = document.documentElement;
  let explicitTheme = storedTheme();
  root.dataset.theme = explicitTheme || systemTheme();
  const analyticsOnLoad = permitsAnalytics(choice());

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('.theme-btn');
    const bar = document.querySelector('meta[name="theme-color"]');
    function apply(theme) {
      root.dataset.theme = theme;
      for (const img of document.querySelectorAll('img[data-mark]')) {
        img.src = img.src.replace(/faceted-on-(light|dark)/, 'faceted-on-' + theme);
      }
      if (bar) bar.content = theme === 'dark' ? '#0f1210' : '#f1f3ef';
      toggle?.setAttribute('aria-pressed', String(theme === 'dark'));
    }
    apply(root.dataset.theme);
    toggle?.addEventListener('click', () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      explicitTheme = next;
      storedTheme(next);
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.startViewTransition(() => apply(next));
      } else apply(next);
    });
    prefersDark.addEventListener('change', () => {
      if (!explicitTheme) apply(systemTheme());
    });

    const panel = document.createElement('aside');
    panel.className = 'privacy-notice';
    panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'privacy-heading');
    panel.innerHTML = `
      <div class="privacy-notice__head">
        <h2 id="privacy-heading" tabindex="-1">Cookies and privacy</h2>
        <button type="button" class="privacy-text-btn" data-customize aria-expanded="false" aria-controls="privacy-options">Customize</button>
      </div>
      <p>One essential cookie saves your choice for 180 days. With your permission, we can remember your theme and use Cloudflare Web Analytics to measure page views and speed. <a href="/cookies/">Cookie policy</a></p>
      <div id="privacy-options" hidden>
        <label><input type="checkbox" name="theme">Remember my theme</label>
        <label><input type="checkbox" name="analytics">Allow Cloudflare Web Analytics</label>
        <button type="button" class="privacy-text-btn" data-save>Save choices</button>
      </div>
      <div class="privacy-notice__actions">
        <button type="button" data-choice="none">Reject all</button>
        <button type="button" data-choice="all">Accept all</button>
      </div>`;
    document.body.append(panel);
    const customize = panel.querySelector('[data-customize]');
    const options = panel.querySelector('#privacy-options');
    const theme = panel.querySelector('[name="theme"]');
    const analytics = panel.querySelector('[name="analytics"]');
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('lynxdb-privacy') : null;
    let opener;
    function expand(open) {
      customize.setAttribute('aria-expanded', String(open));
      customize.textContent = open ? 'Back' : 'Customize';
      options.hidden = !open;
    }
    function show(button) {
      opener = button;
      const current = choice();
      theme.checked = permitsTheme(current);
      analytics.checked = permitsAnalytics(current);
      expand(Boolean(button));
      panel.hidden = false;
      if (button) panel.querySelector('h2').focus({ preventScroll: true });
    }
    function hide() {
      panel.hidden = true;
      opener?.focus({ preventScroll: true });
      opener = null;
    }
    function sync() {
      if (!permitsTheme(choice())) storedTheme();
      if (analyticsOnLoad && !permitsAnalytics(choice())) location.reload();
    }
    function save(value) {
      try {
        document.cookie = key + '=v1-' + value + '; Path=/; Max-Age=15552000; SameSite=Lax' + (secure ? '; Secure' : '');
      } catch { /* If blocked, optional features stay off. */ }
      storedTheme(explicitTheme);
      hide();
      channel?.postMessage('changed');
      sync();
    }
    channel?.addEventListener('message', () => {
      if (choice()) hide();
      sync();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
    customize.addEventListener('click', () => expand(options.hidden));
    panel.querySelector('[data-save]').addEventListener('click', () => {
      save(theme.checked ? (analytics.checked ? 'all' : 'theme') : (analytics.checked ? 'analytics' : 'none'));
    });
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
