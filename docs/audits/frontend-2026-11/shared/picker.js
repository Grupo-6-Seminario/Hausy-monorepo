// Prototype picker harness, following .claude/skills/prototype/PICKER.md.
// Usage:
//   Proto.start({
//     title: 'Tarjeta de resultado',
//     replay: true,              // show ↻ when any variant has motion to re-trigger
//     position: 'bottom',        // 'top' when a variant occupies bottom-center
//     variants: [{ name, axis, render: () => htmlString, setup?: (stage) => cleanup? }],
//   });
// Each variant renders into #stage. setup runs after mount; return a cleanup function.
window.Proto = {
  start({ title, variants, replay = false, position = 'bottom' }) {
    let stage = document.getElementById('stage');
    if (!stage) {
      stage = document.createElement('main');
      stage.id = 'stage';
      document.body.prepend(stage);
    }

    const picker = document.createElement('nav');
    picker.className = 'proto-picker';
    picker.setAttribute('aria-label', 'Prototype variants');
    if (position === 'top') picker.dataset.position = 'top';
    picker.innerHTML =
      '<span class="proto-picker-highlight" aria-hidden="true"></span>' +
      variants.map((v) => `<button class="proto-picker-item">${v.name}</button>`).join('') +
      (replay
        ? '<span class="proto-picker-divider" aria-hidden="true"></span><button class="proto-picker-item proto-picker-replay" aria-label="Replay animation (R)">↻</button>'
        : '');
    document.body.append(picker);

    const caption = document.createElement('div');
    caption.className = 'proto-caption';
    if (position === 'top') caption.dataset.position = 'bottom';
    document.body.append(caption);

    const highlight = picker.querySelector('.proto-picker-highlight');
    const items = [...picker.querySelectorAll('.proto-picker-item:not(.proto-picker-replay)')];
    const replayBtn = picker.querySelector('.proto-picker-replay');
    let current = 0;
    let cleanup = null;

    function moveHighlight() {
      const el = items[current];
      highlight.style.width = el.offsetWidth + 'px';
      highlight.style.transform = `translateX(${el.offsetLeft}px)`;
    }

    function mount(i) {
      if (typeof cleanup === 'function') cleanup();
      cleanup = null;
      stage.innerHTML = '';
      // Clear first, render next frame, so entrance animations re-run.
      requestAnimationFrame(() => {
        stage.innerHTML = variants[i].render();
        if (variants[i].setup) cleanup = variants[i].setup(stage) || null;
      });
    }

    function setActive(i) {
      if (i < 0 || i >= variants.length) return;
      current = i;
      items.forEach((el, j) => {
        el.toggleAttribute('data-active', j === i);
        if (j === i) el.setAttribute('aria-current', 'true');
        else el.removeAttribute('aria-current');
      });
      moveHighlight();
      caption.innerHTML = `<a href="../index.html">← Informe</a><span>${title}</span><b>${variants[i].name}</b><span>${variants[i].axis || ''}</span>`;
      const url = new URL(location);
      url.searchParams.set('v', i + 1);
      history.replaceState(null, '', url);
      mount(i);
    }

    items.forEach((el, i) => el.addEventListener('click', () => setActive(i)));
    replayBtn?.addEventListener('click', () => mount(current));
    window.addEventListener('resize', moveHighlight);

    document.addEventListener('keydown', (e) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const num = parseInt(e.key, 10);
      if (num >= 1 && num <= variants.length) setActive(num - 1);
      else if (e.key === 'ArrowRight') setActive((current + 1) % variants.length);
      else if (e.key === 'ArrowLeft') setActive((current - 1 + variants.length) % variants.length);
      else if (e.key === 'r' || e.key === 'R') mount(current);
    });

    const requested = parseInt(new URLSearchParams(location.search).get('v'), 10);
    setActive(requested >= 1 && requested <= variants.length ? requested - 1 : 0);
    requestAnimationFrame(() => requestAnimationFrame(() => picker.setAttribute('data-ready', '')));
  },
};
