// 原型交互：栈式推入/返回、底部抽屉开合、批准封缄。
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stack = document.querySelector('[data-proto="stack"]');
  const list = stack?.querySelector('[data-layer="list"]');
  const reader = stack?.querySelector('[data-layer="reader"]');
  stack?.addEventListener('click', (e) => {
    if (e.target.closest('[data-proto-open]')) { list.dataset.pos = 'back'; reader.dataset.pos = 'front'; }
    if (e.target.closest('[data-proto="back"]')) { list.dataset.pos = 'front'; reader.dataset.pos = 'right'; }
  });
  const host = document.querySelector('[data-proto="sheet-host"]');
  host?.querySelector('[data-proto="sheet-close"]')?.addEventListener('click', () => host.classList.remove('is-sheet-open'));
  host?.querySelector('[data-proto="sheet-open"]')?.addEventListener('click', () => host.classList.add('is-sheet-open'));
  const draft = host?.querySelector('[data-proto="draft"]');
  const status = (t) => { const n = host.querySelector('[data-proto="status-top"]'); const l = [...n.querySelectorAll('span')].reverse().find((s) => !s.children.length) || n; l.textContent = t; };
  host?.querySelector('[data-proto="approve"]')?.addEventListener('click', () => {
    draft.classList.add('is-sealed'); status('发送中');
    host.querySelector('[data-proto="decision-hint"]').textContent = '已批准 · 正在后台发送';
    setTimeout(() => { status('已发送'); setTimeout(() => host.classList.remove('is-sheet-open'), reduce ? 200 : 700); }, reduce ? 500 : 1400);
  });
})();
