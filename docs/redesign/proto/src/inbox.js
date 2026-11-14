// 原型交互：选中镜片、换信、切邮箱过滤、新信到达、归档、写信窗。只为演示动效。
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const list = document.querySelector('.uf-list');
  const reader = document.querySelector('.uf-reader-body');
  if (!list || !reader) return;
  const lens = document.createElement('div');
  lens.className = 'uf-lens';
  list.prepend(lens);
  const rows = () => [...list.querySelectorAll('[data-proto-row]')].filter((r) => r.style.display !== 'none' && r.dataset.protoNew !== 'true');
  const DATA = {m0: '合同终版，签完扫描回我就行', m1: '11 月电子账单：本期应还 ¥3,486.20', m2: '组会改到下周三 14:00，地点 B204', m3: '[unifold-mail] PR #91 需要你 review', m4: '您的验证码 482913', m5: '周六香山路线我整理好了', m6: '订单 2786 已签收', m7: 'Config 2027 早鸟票今天截止', m8: '2027 春季学期第二轮选课安排'};
  let filter = 'all';
  let current = list.querySelector('[data-proto-row="m2"]');

  function placeLens(row, instant) {
    if (!row) { lens.style.height = '0px'; return; }
    if (instant) lens.style.transition = 'none';
    lens.style.transform = `translateY(${row.offsetTop}px)`;
    lens.style.height = `${row.offsetHeight}px`;
    if (instant) requestAnimationFrame(() => (lens.style.transition = ''));
  }

  function flip(mutate) {
    const before = new Map(rows().map((r) => [r, r.getBoundingClientRect().top]));
    mutate();
    if (reduce) { placeLens(current, true); return; }
    for (const r of rows()) {
      const top = before.get(r);
      if (top == null) continue;
      const dy = top - r.getBoundingClientRect().top;
      if (dy) r.animate([{transform: `translateY(${dy}px)`}, {transform: 'none'}], {duration: 280, easing: 'cubic-bezier(0, 0, 0.2, 1)'});
    }
    placeLens(current);
  }

  function select(row) {
    current = row;
    placeLens(row);
    row.dataset.unread = '';
    const d = DATA[row.dataset.protoRow];
    const h = reader.querySelector('h2');
    if (h && d) h.textContent = d;
    reader.classList.remove('is-entering');
    void reader.offsetWidth;
    reader.classList.add('is-entering');
    reader.closest('.uf-reader').scrollTop = 0;
  }

  list.addEventListener('click', (e) => {
    const row = e.target.closest('[data-proto-row]');
    if (row) select(row);
  });

  // 切换邮箱：离开的行先淡出，剩下的行 FLIP 补位
  const tabs = [...document.querySelectorAll('[data-proto-acct]')];
  tabs.forEach((tab) => tab.addEventListener('click', () => {
    const on = tabs.find((t) => t.dataset.selected === 'selected');
    if (!on || on === tab) return;
    const a = on.className; on.className = tab.className; tab.className = a;
    const ia = on.querySelector('.astryx-tab-indicator'); const ib = tab.querySelector('.astryx-tab-indicator');
    if (ia && ib) { const c = ia.className; ia.className = ib.className; ib.className = c; ia.removeAttribute('data-selected'); ib.dataset.selected = 'selected'; }
    on.removeAttribute('data-selected'); on.removeAttribute('aria-current'); tab.dataset.selected = 'selected'; tab.setAttribute('aria-current', 'true');
    const via = tab.dataset.protoAcct;
    filter = via;
    const all = [...list.querySelectorAll('[data-proto-row]')].filter((r) => r.dataset.protoNew !== 'true');
    flip(() => all.forEach((r) => { r.style.display = via === 'all' || r.dataset.protoVia === via ? '' : 'none'; }));
    const first = rows()[0];
    if (first) select(first);
  }));

  // 归档当前信
  document.querySelector('[data-proto="archive"]')?.addEventListener('click', () => {
    const row = current; if (!row) return;
    const next = rows()[rows().indexOf(row) + 1] || rows()[rows().indexOf(row) - 1];
    row.classList.add('is-leaving');
    setTimeout(() => { flip(() => { row.style.display = 'none'; }); if (next) select(next); }, reduce ? 120 : 150);
  });

  // 3 秒后 IDLE 推来一封新信
  setTimeout(() => {
    const nr = list.querySelector('[data-proto-new="true"]');
    if (!nr) return;
    const show = filter === 'all' || filter === nr.dataset.protoVia;
    flip(() => { nr.dataset.protoNew = ''; if (show) nr.classList.add('is-arriving'); else nr.style.display = 'none'; });
    const c = document.querySelector('[data-proto="unread-count"]');
    if (c) c.textContent = String(Number(c.textContent) + 1);
  }, 3000);

  // 写信窗
  const card = document.querySelector('[data-proto="compose-card"]');
  document.querySelector('[data-proto="compose"]')?.addEventListener('click', () => {
    card.hidden = false; card.classList.remove('is-open'); void card.offsetWidth; card.classList.add('is-open');
    card.querySelector('input')?.focus();
  });
  card?.querySelector('[data-proto="compose-close"]')?.addEventListener('click', () => { card.hidden = true; });
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea')) return;
    if (e.key === 'c') document.querySelector('[data-proto="compose"]')?.click();
    if (e.key === 'e') document.querySelector('[data-proto="archive"]')?.click();
    if (e.key === 'j' || e.key === 'k') { const rs = rows(); const i = rs.indexOf(current) + (e.key === 'j' ? 1 : -1); if (rs[i]) select(rs[i]); }
  });

  requestAnimationFrame(() => placeLens(current, true));
  addEventListener('resize', () => placeLens(current, true));
})();
