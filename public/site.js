// Look and feel only: sticky header, mobile menu, progress bar, reveal on scroll, back-to-top.
(() => {
  document.documentElement.classList.add('js');
  const header = document.querySelector('header');
  const nav = header.querySelector('nav');
  const btn = document.createElement('button');
  btn.className = 'menu-btn'; btn.type = 'button';
  btn.setAttribute('aria-label', 'मेन्यू'); btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<span></span>';
  header.querySelector('.nav').appendChild(btn);
  const setMenu = (open) => { header.classList.toggle('menu-open', open); btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', () => setMenu(!header.classList.contains('menu-open')));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

  const prog = document.createElement('div'); prog.id = 'prog'; document.body.prepend(prog);
  const up = document.querySelector('.up');
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
    header.classList.toggle('scrolled', y > 8);
    up?.classList.toggle('show', y > 700);
    prog.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  // active nav link
  const links = [...nav.querySelectorAll('a[href^="#"]')];
  const spy = new IntersectionObserver((es) => es.forEach((en) => {
    if (en.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + en.target.id));
  }), { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const s = document.querySelector(a.getAttribute('href')); if (s) spy.observe(s); });

  // WhatsApp button steps aside when a form button, tick box or upload row is under it
  const wa = document.querySelector('.wa');
  if (wa) {
    const controls = document.querySelectorAll('form button, form input, form select, form textarea, .upl .prev a');
    const dodge = () => {
      const a = wa.getBoundingClientRect();
      wa.classList.toggle('away', [...controls].some((el) => {
        const b = el.getBoundingClientRect();
        return b.width > 1 && b.left < a.right + 8 && b.right > a.left - 8 && b.top < a.bottom + 8 && b.bottom > a.top - 8;
      }));
    };
    addEventListener('scroll', dodge, { passive: true });
    addEventListener('resize', dodge);
    dodge();
  }

  // reveal: section heads, cards, rows; staggered inside grids
  const groups = ['.sec-head', '.range', '.who > div', '.steps > li', '.fee-card', '.tbl-wrap', '.calc', '.card', '.safe', 'details', 'fieldset', '.undertake', '.contact-list li', 'form.enq', '.chips'];
  const show = new IntersectionObserver((es) => es.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add('in'); show.unobserve(en.target); }
  }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll(groups.join(',')).forEach((el) => {
    if (el.closest('.doc')) return;
    const sibs = [...el.parentElement.children].filter((c) => c.matches(groups.join(',')));
    el.style.setProperty('--d', `${Math.min(sibs.indexOf(el), 5) * 0.08}s`);
    el.classList.add('rv'); show.observe(el);
  });
})();
