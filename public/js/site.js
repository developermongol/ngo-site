const burger = document.querySelector('.navbar-burger');
burger.addEventListener('click', () => {
  const open = burger.classList.toggle('is-active');
  document.getElementById('menu').classList.toggle('is-active', open);
  burger.setAttribute('aria-expanded', open);
});
document.addEventListener('submit', (e) => {
  const msg = e.target.dataset.confirm;
  if (msg && !confirm(msg)) return e.preventDefault();
  // Видео оруулах үед дахин дарахаас сэргийлнэ
  const b = e.target.querySelector('button:not([type=button])');
  if (b && e.target.method === 'post') setTimeout(() => b.classList.add('is-loading'));
});
addEventListener('pageshow', () => document.querySelectorAll('.is-loading').forEach((b) => b.classList.remove('is-loading')));
document.querySelector('[data-print]')?.addEventListener('click', () => print());
