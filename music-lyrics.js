// Lyrics are fetched once per track, only by the main view or lyrics component.
// No Spotify tokens or Firebase credentials are sent to the lyrics provider.
export function parseLrc(source = '') {
  const offset = Number(source.match(/\[offset:\s*(-?\d+)\]/i)?.[1] || 0);
  const lines = [];
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const stamp of stamps) {
      const fraction = Number((stamp[3] || '').padEnd(3, '0'));
      lines.push({ time: Math.max(0, Number(stamp[1]) * 60000 + Number(stamp[2]) * 1000 + fraction - offset), text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

export function activeLine(lines, position) {
  let lo = 0, hi = lines.length - 1, result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= position) { result = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return result;
}

export function playbackPosition(status, elapsed = 0) {
  const progress = Number(status?.progress) || 0;
  const duration = Number(status?.duration) || Infinity;
  // Stop extrapolating if the host disconnects; never scroll a whole song on stale data.
  return Math.min(duration, Math.max(0, progress + (status?.is_playing ? Math.min(Math.max(0, elapsed), 6000) : 0)));
}

export function trackSignature(status) {
  if (!status?.song || !status?.artist) return '';
  return JSON.stringify([status.track_id || '', status.song, status.artist, status.album || '', Math.round((status.duration || 0) / 1000)]);
}

export function createLyricsPanel({ storage = window.ccStorage, fetcher = window.fetch.bind(window), now = () => performance.now() } = {}) {
  const params = new URLSearchParams(location.search);
  const component = params.get('component');
  const nativeDock = params.get('nativeLyrics') === '2';
  if ((nativeDock && !component) || (component && component !== 'music_lyrics')) {
    return { setActive() {}, setStatus() {}, destroy() {} };
  }
  if (component === 'music_lyrics') document.documentElement.classList.add('lyrics-component');
  if (document.getElementById('dpLyrics')) return window.dpLyrics;
  const read = (key, fallback) => { try { return storage?.getItem(key) ?? fallback; } catch { return fallback; } };
  const save = (key, value) => { try { storage?.setItem(key, String(value)); } catch {} };
  const panel = document.createElement('section');
  panel.id = 'dpLyrics';
  panel.className = 'dp-lyrics';
  panel.setAttribute('aria-label', 'Текст песни');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="dp-lyrics-head">
      <div class="dp-lyrics-meta"><span class="dp-lyrics-kicker">ТЕКСТ ПЕСНИ</span><strong class="dp-lyrics-title"></strong></div>
      <button type="button" data-action="smaller" aria-label="Уменьшить текст">А−</button>
      <button type="button" data-action="larger" aria-label="Увеличить текст">А+</button>
      <button type="button" data-action="hide" aria-label="Свернуть текст песни">−</button>
    </div>
    <div class="dp-lyrics-body" tabindex="0" aria-label="Строки песни"></div>
    <div class="dp-lyrics-foot"><span class="dp-lyrics-mode" role="status"></span>
      <div class="dp-lyrics-sync" hidden>
        <button type="button" data-action="later" title="Показывать строки на полсекунды позже" aria-label="Строки позже на полсекунды">−</button>
        <output class="dp-lyrics-offset" title="Сдвиг текста относительно музыки"></output>
        <button type="button" data-action="earlier" title="Показывать строки на полсекунды раньше" aria-label="Строки раньше на полсекунды">+</button>
      </div>
      <button type="button" data-action="follow" hidden>К текущей строке</button>
      <button type="button" data-action="retry" hidden>Повторить</button>
      <a href="https://lrclib.net" target="_blank" rel="noopener noreferrer" title="Источник текста">LRCLIB ↗</a>
    </div>`;
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'dp-lyrics-toggle'; toggle.textContent = '♫ Текст';
  toggle.setAttribute('aria-label', 'Показать текст песни'); toggle.hidden = true;
  document.body.append(panel, toggle);
  const body = panel.querySelector('.dp-lyrics-body');
  const title = panel.querySelector('.dp-lyrics-title');
  const mode = panel.querySelector('.dp-lyrics-mode');
  const sync = panel.querySelector('.dp-lyrics-sync');
  const follow = panel.querySelector('[data-action="follow"]');
  const retry = panel.querySelector('[data-action="retry"]');
  const cache = new Map();
  let enabled = false, collapsed = read('dp_lyrics_hidden', '0') === '1';
  let size = Math.min(40, Math.max(18, Number(read('dp_lyrics_size', '25')) || 25));
  let offset = Math.min(10000, Math.max(-10000, Number(read('dp_lyrics_offset', '0')) || 0));
  let status = null, received = 0, key = '', loaded = '', lines = [], nodes = [], current = -2;
  let controller = null, requestVersion = 0, autoFollow = true, timer = null;
  let reportedCompact;
  const nativeMain = () => !component && document.documentElement.classList.contains('native-lyrics-window');
  const visible = () => enabled && !!key && !collapsed && !nativeMain();
  const updateControls = () => {
    panel.style.setProperty('--lyrics-size', size + 'px');
    panel.querySelector('.dp-lyrics-offset').value = (offset > 0 ? '+' : '') + (offset / 1000).toFixed(1) + ' с';
  };
  updateControls();
  function stopRequest() { requestVersion++; controller?.abort(); controller = null; }
  function showMessage(text, state) {
    lines = []; nodes = []; current = -2;
    const message = document.createElement('p'); message.className = 'dp-lyrics-message'; message.textContent = text;
    body.replaceChildren(message); body.scrollTop = 0;
    body.classList.remove('is-synced');
    mode.textContent = state || ''; sync.hidden = true; follow.hidden = true;
  }
  function draw(data) {
    retry.hidden = true;
    lines = parseLrc(data?.syncedLyrics || ''); current = -2; autoFollow = true; follow.hidden = true;
    if (data?.instrumental) { showMessage('Инструментальная композиция', 'Без слов'); return; }
    const plain = typeof data?.plainLyrics === 'string' ? data.plainLyrics.trim() : '';
    if (!lines.some(line => line.text) && !plain) { showMessage('Текст этой песни пока не найден', 'Нет текста'); return; }
    if (!lines.some(line => line.text)) lines = [];
    const rows = lines.length ? lines : plain.split(/\r?\n/).map(text => ({ text }));
    nodes = rows.map(line => {
      const el = document.createElement('p'); el.className = 'dp-lyrics-line'; el.textContent = line.text || '♪'; return el;
    });
    body.replaceChildren(...nodes); body.scrollTop = 0;
    body.classList.toggle('is-synced', !!lines.length);
    sync.hidden = !lines.length;
    mode.textContent = lines.length ? 'В такт музыке' : 'Листай вручную';
    tick(true);
  }
  async function load() {
    if (!visible() || loaded === key || controller) return;
    const requestedKey = key, version = ++requestVersion;
    if (cache.has(key)) { loaded = key; draw(cache.get(key)); return; }
    showMessage('Ищем текст…', ''); retry.hidden = true;
    const abort = new AbortController(); controller = abort;
    const timeout = setTimeout(() => abort.abort(), 12000);
    const params = new URLSearchParams({ track_name: status.song, artist_name: status.artist });
    if (status.album) params.set('album_name', status.album);
    if (status.duration > 0) params.set('duration', String(Math.round(status.duration / 1000)));
    try {
      const response = await fetcher('https://lrclib.net/api/get?' + params, { signal: abort.signal, credentials: 'omit' });
      if (!response.ok && response.status !== 404) throw new Error('Lyrics unavailable');
      const data = response.status === 404 ? null : await response.json();
      if (version !== requestVersion || key !== requestedKey) return;
      cache.set(key, data);
      if (cache.size > 30) cache.delete(cache.keys().next().value);
      loaded = key; draw(data);
    } catch {
      if (version !== requestVersion) return;
      loaded = key; // Retry is explicit, rather than retrying on every status heartbeat.
      showMessage('Не удалось загрузить текст', 'Проверь соединение'); retry.hidden = false;
    } finally {
      clearTimeout(timeout);
      if (controller === abort) controller = null;
    }
  }
  function tick(force = false) {
    if (!visible() || !lines.length) return;
    const index = activeLine(lines, playbackPosition(status, now() - received) + offset);
    if (!force && index === current) return;
    nodes.forEach((node, i) => {
      node.classList.toggle('is-current', i === index);
      node.classList.toggle('is-past', i < index);
      if (i === index) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    });
    current = index;
    if (autoFollow && nodes[index]) {
      const target = nodes[index];
      const top = target.offsetTop - (body.clientHeight - target.offsetHeight) / 2;
      body.scrollTo({ top: Math.max(0, top), behavior: force || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }
  function refresh() {
    if (nativeDock && component === 'music_lyrics' && reportedCompact !== collapsed) {
      reportedCompact = collapsed;
      console.log(collapsed ? '[LYRICS_COMPACT]' : '[LYRICS_EXPANDED]');
    }
    panel.hidden = !visible(); toggle.hidden = !(enabled && key && collapsed && !nativeMain());
    if (visible()) { if (!timer) timer = setInterval(tick, 100); void load(); }
    else { clearInterval(timer); timer = null; stopRequest(); }
  }
  function pauseFollow() { if (lines.length) { autoFollow = false; follow.hidden = false; } }
  body.addEventListener('wheel', pauseFollow, { passive: true });
  body.addEventListener('touchstart', pauseFollow, { passive: true });
  body.addEventListener('keydown', event => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) pauseFollow(); });
  panel.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.action;
    if (action === 'hide') { collapsed = true; save('dp_lyrics_hidden', '1'); refresh(); }
    if (action === 'larger' || action === 'smaller') { size = Math.min(40, Math.max(18, size + (action === 'larger' ? 2 : -2))); save('dp_lyrics_size', size); updateControls(); tick(true); }
    if (action === 'earlier' || action === 'later') { offset = Math.min(10000, Math.max(-10000, offset + (action === 'earlier' ? 500 : -500))); save('dp_lyrics_offset', offset); updateControls(); tick(true); }
    if (action === 'follow') { autoFollow = true; follow.hidden = true; tick(true); }
    if (action === 'retry') { loaded = ''; void load(); }
  });
  toggle.addEventListener('click', () => { collapsed = false; save('dp_lyrics_hidden', '0'); refresh(); tick(true); });
  // Drag the header without stealing button clicks; dedicated native windows stay fitted.
  let drag = null;
  panel.querySelector('.dp-lyrics-head').addEventListener('pointerdown', event => {
    if (component || event.target.closest('button') || event.button !== 0) return;
    const rect = panel.getBoundingClientRect(); drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
  });
  panel.querySelector('.dp-lyrics-head').addEventListener('pointermove', event => {
    if (!drag) return;
    panel.style.left = Math.max(0, Math.min(innerWidth - panel.offsetWidth, drag.left + event.clientX - drag.x)) + 'px';
    panel.style.top = Math.max(0, Math.min(innerHeight - panel.offsetHeight, drag.top + event.clientY - drag.y)) + 'px';
    panel.style.bottom = 'auto'; panel.style.transform = 'none';
  });
  panel.querySelector('.dp-lyrics-head').addEventListener('pointerup', () => { drag = null; });
  panel.querySelector('.dp-lyrics-head').addEventListener('lostpointercapture', () => { drag = null; });
  const api = {
    setActive(active) { enabled = !!active; refresh(); },
    setStatus(value) {
      const next = trackSignature(value); status = value; received = now();
      if (next !== key) {
        stopRequest(); key = next; loaded = ''; lines = []; nodes = []; current = -2; autoFollow = true;
        title.textContent = value?.song ? `${value.artist} — ${value.song}` : '';
        title.title = title.textContent; body.replaceChildren();
      }
      refresh(); tick();
    },
    destroy() { stopRequest(); clearInterval(timer); panel.remove(); toggle.remove(); }
  };
  window.dpLyrics = api;
  return api;
}
