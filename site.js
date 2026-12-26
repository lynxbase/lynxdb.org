(() => {
  // Follow the same stable channel as install.sh. The pinned HTML links also work
  // on previews and if release metadata is unavailable.
  async function refreshDownloads(installer) {
    const base = 'https://dl.lynxdb.org';
    const read = async path => {
      const response = await fetch(base + path);
      return response.ok ? (await response.text()).trim() : '';
    };
    const version = await read('/channels/stable');
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(version)) return;
    const tag = await read('/versions/' + version);
    if (tag !== 'v' + version + '-stable' && tag !== 'v' + version + '-lts') return;
    for (const link of installer.querySelectorAll('[data-archive]')) {
      link.href = base + '/dist/' + tag + '/lynxdb-' + version + '-' + link.dataset.archive;
    }
  }

  const installer = document.querySelector('#install .get');
  if (installer) {
    const { userAgent, userAgentData, platform, maxTouchPoints } = navigator;
    const mobile = userAgentData?.mobile || /Android|iPhone|iPod|iPad|Mobile/i.test(userAgent)
      || (platform === 'MacIntel' && maxTouchPoints > 1);
    if (mobile) {
      installer.classList.add('is-mobile');
      const panel = installer.querySelector('#p-linux');
      panel.removeAttribute('role');
      panel.removeAttribute('aria-labelledby');
    } else {
      // Seed the selection before system.js initializes the panels and motion.js
      // positions the indicator, without firing a synthetic click.
      const os = userAgent.match(/Windows|Macintosh|Mac OS X|Linux/i)?.[0] || userAgentData?.platform || platform;
      const tab = /^Mac/i.test(os) ? 't-macos' : /^Win/i.test(os) ? 't-windows' : 't-linux';
      for (const button of installer.querySelectorAll('[role="tab"]')) {
        button.setAttribute('aria-selected', String(button.id === tab));
      }
    }
  }

  // The stylesheet's media query also controls loading. A resized desktop can
  // enter the full layout later without navigating or starting a second demo.
  const reading = matchMedia(document.getElementById('reading-layout').media);
  let loaded = false;
  function syncLayout() {
    document.documentElement.dataset.motion = reading.matches ? 'off' : '';
    if (reading.matches || loaded) return;
    loaded = true;
    import('./assets/motion/motion.js');
    import('./assets/layout/layout.js');
    import('./hero-river.js');
    import('./hero.js');
    import('./webui.js');
    import('./ingest.js');

    const grid = document.querySelector('.eg__grid');
    const read = new Set([9, 26, 41]);
    for (let n = 0; n < 48; n++) {
      const i = document.createElement('i');
      if (read.has(n)) i.className = 'r';
      grid.append(i);
    }
    if (installer && !installer.classList.contains('is-mobile') && location.origin === 'https://lynxdb.org') {
      refreshDownloads(installer).catch(() => {});
    }
  }
  reading.addEventListener('change', syncLayout);
  syncLayout();

  const status = document.querySelector('[data-copy-status]');
  document.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const text = btn.closest('.cmd').querySelector('code').textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.classList.add('is-done');
        if (status) status.textContent = 'Command copied';
        setTimeout(() => { btn.classList.remove('is-done'); if (status) status.textContent = ''; }, 1800);
      } catch {
        if (status) status.textContent = 'Copy failed. Select the command and copy it by hand.';
      }
    });
  });
})();
