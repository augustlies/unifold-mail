// 原型交互：批准 → 正文封缄 + 对勾描出 → 状态翻成「发送中」再「已发送」；队列计数跳动；驳回需二次确认。
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const draft = document.querySelector('[data-proto="draft"]');
  const approve = document.querySelector('[data-proto="approve"]');
  const toast = document.querySelector('[data-proto="toast"]');
  const toastText = document.querySelector('[data-proto="toast-text"]');
  const pending = document.querySelector('[data-proto="pending"]');
  const hint = document.querySelector('[data-proto="decision-hint"]');
  const setStatus = (t) => document.querySelectorAll('[data-proto="status"], [data-proto="status-top"]').forEach((n) => {
    const label = [...n.querySelectorAll('span')].reverse().find((s) => s.children.length === 0) || n; label.textContent = t; });
  const showToast = (t) => { toastText.textContent = t; toast.hidden = false; toast.classList.remove('is-open'); void toast.offsetWidth; toast.classList.add('is-open'); };
  let done = false;
  function doApprove() {
    if (done) return; done = true;
    approve.setAttribute('aria-disabled', 'true');
    draft.classList.add('is-sealed');
    setStatus('发送中');
    hint.textContent = '已批准 · 归一正在后台发送，可以离开这一页。';
    pending.textContent = '1'; pending.classList.add('is-ticking');
    document.querySelectorAll('.uf-rail-count [title]').forEach((b) => { b.title = '1'; const t = b.querySelector('span') || b; t.textContent = '1'; });
    showToast('已批准，正在从清华邮箱发出…');
    setTimeout(() => { setStatus('已发送'); showToast('已发送给 王思远 · 09:21'); document.querySelector('[data-proto-queue="a1"]')?.classList.add('is-done'); }, reduce ? 600 : 1600);
  }
  approve?.addEventListener('click', doApprove);
  addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') doApprove(); });
  document.querySelector('[data-proto="reject"]')?.addEventListener('click', () => {
    if (done) return;
    if (confirm('驳回后 Agent 会收到「被驳回」，这封信不会发出。确定驳回？')) { done = true; setStatus('已驳回'); showToast('已驳回，这封信不会发出'); }
  });
})();
