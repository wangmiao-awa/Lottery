/* Adapted from ymh0000123/dsh-theme-endfield (MIT), commit c7868c2870f0677f743f0a1825ef5f5b5e2e55a5
 * src/client/30-boot-loader.js and src/client/31-thunder.js. */
(function () {
  'use strict';

  const SKIN = '#app[data-skin="endfield"]';
  const RAMP_MS = 1750, HOLD_MS = 220, WIPE_MS = 520, EXIT_MS = 620;
  const THUNDER_MS = 3000;
  let active = null;

  function stop() {
    if (active) active.abort();
  }

  function mount(attribute, timeout) {
    stop();
    const app = document.querySelector(SKIN);
    if (!app) return null;

    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const close = () => controller.abort();
    const el = document.createElement('div');
    el.setAttribute(attribute, '');
    el.setAttribute('translate', 'no');
    el.setAttribute('aria-hidden', 'true');
    app.appendChild(el);

    // Dismiss on the overlay itself so a tap cannot also start the next draw.
    el.addEventListener('click', close, { signal });
    el.addEventListener('touchend', event => {
      event.preventDefault();
      close();
    }, { signal, passive: false });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }, { capture: true, signal });
    window.addEventListener('pagehide', close, { signal });
    const observer = new MutationObserver(() => {
      if (!app.matches(SKIN) || !el.isConnected) close();
    });
    observer.observe(app, { attributeFilter: ['data-skin'], childList: true });
    const timer = setTimeout(close, timeout);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      observer.disconnect();
      el.remove();
      if (active === controller) active = null;
    }, { once: true });
    return { el, signal, close };
  }

  function boot() {
    const run = mount('data-endfield-loader', RAMP_MS + 1600 + WIPE_MS + EXIT_MS + 400);
    if (!run) return;
    const { el, signal, close } = run;
    el.lang = 'en';
    el.className = 'notranslate';
    el.innerHTML = `
      <div data-endfield-loader-tex></div>
      <div data-endfield-loader-track></div>
      <div data-endfield-loader-fill></div>
      <div data-endfield-loader-meter>
        <span data-endfield-loader-tick></span>
        <span data-endfield-loader-pct></span>
        <span data-endfield-loader-status></span>
      </div>
      <div data-endfield-loader-brand>
        <span data-endfield-loader-kicker></span>
        <span data-endfield-loader-word data-endfield-loader-word1></span>
        <span data-endfield-loader-word data-endfield-loader-word2></span>
        <span data-endfield-loader-detail>
          <span data-endfield-loader-chev></span>
          <span data-endfield-loader-sub></span>
          <span data-endfield-loader-seq></span>
          <span data-endfield-loader-squares>
            <i data-on></i><i data-on></i><i data-on></i><i></i><i></i><i></i>
            <i data-on></i><i data-on></i><i></i><i></i><i></i><i></i>
          </span>
        </span>
        <span data-endfield-loader-tag></span>
      </div>
      <div data-endfield-loader-wipe></div>`;

    const fill = el.querySelector('[data-endfield-loader-fill]');
    const meter = el.querySelector('[data-endfield-loader-meter]');
    const pct = el.querySelector('[data-endfield-loader-pct]');
    const status = el.querySelector('[data-endfield-loader-status]');
    const wipe = el.querySelector('[data-endfield-loader-wipe]');
    const start = performance.now();
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const ease = t => 1 - Math.pow(1 - Math.min(t, 1), 3);
    let frame, tick;

    // Both clocks read elapsed time. Only the frame callback schedules frames,
    // so the fallback interval cannot start overlapping animation loops.
    function paint() {
      const elapsed = performance.now() - start;
      if (!el.hasAttribute('data-endfield-loader-complete')) {
        const progress = ease(elapsed / RAMP_MS);
        const value = Math.round(progress * 100);
        const label = value < 45 ? 'Connecting...' : value < 99 ? 'Updating...' : 'Ready';
        if (status.textContent !== label) status.textContent = label;
        if (pct.textContent !== value + '%') pct.textContent = value + '%';
        fill.style.height = (progress * 100).toFixed(2) + '%';
        // Measure after setting both strings. The empty meter has no line boxes.
        const height = el.clientHeight;
        const maxTop = Math.max(0, height - meter.offsetHeight - 64);
        meter.style.top = Math.min(height * progress + 10, maxTop).toFixed(1) + 'px';
        if (value === 100) {
          meter.style.top = 'auto';
          meter.style.bottom = '64px';
        }
        if (elapsed >= RAMP_MS) el.setAttribute('data-endfield-loader-complete', '');
      }

      const sweep = elapsed - RAMP_MS - HOLD_MS;
      if (sweep < 0) return;
      if (sweep >= WIPE_MS + EXIT_MS || motion.matches) {
        close();
        return;
      }
      if (!el.hasAttribute('data-endfield-loader-wiping')) {
        el.setAttribute('data-endfield-loader-wiping', '');
        clearInterval(tick);
        tick = setInterval(paint, 30);
        wipe.style.opacity = '1';
      }
      wipe.style.width = (10 + ease(sweep / WIPE_MS) * (el.clientWidth - 10)).toFixed(1) + 'px';
      if (sweep > WIPE_MS) {
        el.setAttribute('data-endfield-loader-exit', '');
        el.style.opacity = (1 - (sweep - WIPE_MS) / EXIT_MS).toFixed(3);
      }
    }

    function animate() {
      paint();
      if (!signal.aborted) frame = requestAnimationFrame(animate);
    }
    signal.addEventListener('abort', () => {
      clearInterval(tick);
      cancelAnimationFrame(frame);
    }, { once: true });
    tick = setInterval(paint, 60);
    animate();
  }

  function reveal(name) {
    if (typeof name !== 'string' || !name.trim()) return;
    const run = mount('data-endfield-thunder', THUNDER_MS);
    if (!run) return;
    const { el, signal } = run;
    const word = document.createElement('span');
    word.setAttribute('data-endfield-thunder-word', '');
    word.textContent = name;
    /* 多人揭晓时姓名用换行分隔，按多行展示而不是压成一行。 */
    if (name.includes('\n')) word.setAttribute('data-wrap', '');
    const footer = document.createElement('span');
    footer.setAttribute('data-endfield-thunder-footer', '');
    // The font maps Latin letters and digits to glyphs. Keep mixed-script names intact above it.
    const latin = /^[\x20-\x7e]+$/.test(name) ? name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim() : '';
    footer.textContent = latin.slice(0, 18).trimEnd() || 'WINNER';
    el.append(word, footer);

    // offsetWidth ignores the animated scale. Keep the original size when it
    // fits, then prefer two readable lines over tiny or truncated names.
    const multiLine = name.includes('\n');
    function fit() {
      word.style.fontSize = '';
      /*
       * 多人揭晓（换行分隔）必须一直保持多行排版：
       * 这里若清掉 data-wrap，名字会被压回一行并撑满屏幕。
       */
      if (multiLine) word.setAttribute('data-wrap', '');
      else word.removeAttribute('data-wrap');
      const base = parseFloat(getComputedStyle(word).fontSize);
      const width = el.clientWidth * 0.88;
      const height = el.clientHeight * 0.72;
      const ratio = Math.min(width / word.offsetWidth, height / word.offsetHeight);
      if (!multiLine && ratio >= 1) return;
      /*
       * 多人：CSS 的 clamp 字号会把整屏占满，必须用内联字号压住。
       * 按行数与实际可用高度算，并限制在 96px 以内，保证不盖住转盘。
       */
      const lines = multiLine ? name.split('\n').length : 1;
      const size = multiLine
        ? Math.min(96, height / (lines * 1.24))
        : base * ratio;
      if (size < 24) {
        word.setAttribute('data-wrap', '');
        word.style.fontSize = Math.min(32, Math.max(20, size * 1.85)) + 'px';
        if (word.offsetHeight <= height) return;
      }
      word.style.fontSize = size + 'px';
    }
    fit();
    window.addEventListener('resize', fit, { signal });
  }

  window.EndfieldSequence = { boot, reveal, stop };
})();
