// Shri Krishna Financial Service – menu, scroll animations, EMI calculator, multi-step lead forms.
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const motionOK = !matchMedia('(prefers-reduced-motion: reduce)').matches;
document.documentElement.classList.add('js');

const STATES = [
  'आंध्र प्रदेश', 'अरुणाचल प्रदेश', 'असम', 'बिहार', 'छत्तीसगढ़', 'गोवा', 'गुजरात', 'हरियाणा', 'हिमाचल प्रदेश',
  'झारखंड', 'कर्नाटक', 'केरल', 'मध्य प्रदेश', 'महाराष्ट्र', 'मणिपुर', 'मेघालय', 'मिज़ोरम', 'नागालैंड', 'ओडिशा',
  'पंजाब', 'राजस्थान', 'सिक्किम', 'तमिलनाडु', 'तेलंगाना', 'त्रिपुरा', 'उत्तर प्रदेश', 'उत्तराखंड', 'पश्चिम बंगाल',
  'अंडमान और निकोबार', 'चंडीगढ़', 'दादरा नगर हवेली और दमन दीव', 'दिल्ली', 'जम्मू और कश्मीर', 'लद्दाख', 'लक्षद्वीप', 'पुडुचेरी',
];
for (const select of $$('select[data-states]')) select.append(...STATES.map((s) => new Option(s, s)));

// ---------- header, menu, active link ----------
const header = $('.top');
const burger = $('.burger');
const menu = $('#menu');
function setMenu(open) {
  menu.classList.toggle('open', open);
  burger.setAttribute('aria-expanded', String(open));
  burger.setAttribute('aria-label', open ? 'मेन्यू बंद करें' : 'मेन्यू खोलें');
}
burger?.addEventListener('click', () => setMenu(!menu.classList.contains('open')));
menu?.addEventListener('click', (e) => e.target.closest('a') && setMenu(false));
addEventListener('keydown', (e) => e.key === 'Escape' && menu?.classList.contains('open') && (setMenu(false), burger.focus()));

const up = $('.fab.up');
const prog = $('#prog');
let ticking = false;
const onScroll = () => {
  ticking = false;
  header?.classList.toggle('scrolled', scrollY > 8);
  if (up) up.hidden = scrollY < 600;
  const max = document.documentElement.scrollHeight - innerHeight;
  if (prog) prog.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, scrollY / max) : 0) + ')';
};
addEventListener('scroll', () => ticking || ((ticking = true), requestAnimationFrame(onScroll)), { passive: true });
onScroll();
up?.addEventListener('click', () => scrollTo({ top: 0, behavior: motionOK ? 'smooth' : 'auto' }));

const year = $('#year');
if (year) year.textContent = new Date().getFullYear();

if ('IntersectionObserver' in window) {
  const links = new Map($$('#menu a').map((a) => [a.getAttribute('href').slice(1), a]));
  const spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        links.forEach((a) => a.classList.remove('on'));
        links.get(e.target.id)?.classList.add('on');
      }
    },
    { rootMargin: '-45% 0px -50% 0px' },
  );
  links.forEach((_, id) => document.getElementById(id) && spy.observe(document.getElementById(id)));

  const show = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          show.unobserve(e.target);
        }
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  $$('[data-a], [data-line]').forEach((el) => show.observe(el));
} else {
  $$('[data-a], [data-line]').forEach((el) => el.classList.add('in'));
}

// ---------- EMI calculator ----------
const amt = $('#c-amt');
const rate = $('#c-rate');
const yrs = $('#c-yrs');
function fill(range) {
  range.style.setProperty('--p', `${((range.value - range.min) / (range.max - range.min)) * 100}%`);
}
function emi() {
  if (!amt) return;
  const p = Number(amt.value);
  const r = Number(rate.value) / 1200;
  const n = Number(yrs.value) * 12;
  const m = r ? (p * r * (1 + r) ** n) / ((1 + r) ** n - 1) : p / n;
  const total = m * n;
  $('#o-amt').textContent = inr(p);
  $('#o-rate').textContent = `${Number(rate.value).toLocaleString('en-IN')}%`;
  $('#o-yrs').textContent = `${yrs.value} साल`;
  $('#r-emi').textContent = inr(m);
  $('#r-p').textContent = inr(p);
  $('#r-i').textContent = inr(total - p);
  $('#r-t').textContent = inr(total);
  $('#r-bar').style.width = `${(p / total) * 100}%`;
  [amt, rate, yrs].forEach(fill);
}
[amt, rate, yrs].forEach((el) => el?.addEventListener('input', emi));
emi();

// Choose the amount chip that matches the calculator, or the purpose from a card.
const loanForm = $('#apply');
function pickAmount(value) {
  const n = Number(value);
  const label = n <= 500000 ? '₹3 – 5 लाख' : n <= 1000000 ? '₹5 – 10 लाख' : n <= 2500000 ? '₹10 – 25 लाख' : '₹25 – 50 लाख';
  const radio = $$('input[name="amount_range"]', loanForm).find((r) => r.value === label);
  if (radio) radio.checked = true;
}
$('#c-cta')?.addEventListener('click', () => pickAmount(amt.value));
$$('[data-purpose]').forEach((a) =>
  a.addEventListener('click', () => {
    loanForm.elements.purpose.value = a.dataset.purpose;
  }),
);
// Focus the first field after jumping to the form, without scrolling twice.
$$('a[href="#apply"]').forEach((a) =>
  a.addEventListener('click', () => setTimeout(() => $('.stp.on', loanForm)?.querySelector('input, select')?.focus({ preventScroll: true }), motionOK ? 500 : 0)),
);

// ---------- optional Cloudflare Turnstile ----------
const siteKey = $('meta[name="turnstile-sitekey"]')?.content.trim();
if (siteKey) {
  window.onTurnstileLoad = () =>
    $$('.lead-form .ts').forEach((box) => {
      box.hidden = false;
      window.turnstile.render(box, { sitekey: siteKey, language: 'hi' });
    });
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit';
  s.async = true;
  document.head.append(s);
}

// ---------- lead forms ----------
const PHONE = /^(\+91|91|0)?[6-9]\d{9}$/;
function invalid(el) {
  if (el.type === 'checkbox') return el.required && !el.checked;
  if (el.type === 'radio') return el.required && !$$(`input[name="${el.name}"]`, el.form).some((r) => r.checked);
  const value = el.value.trim();
  if (el.required && !value) return true;
  if (el.name === 'name') return value.length < 2;
  if (el.name === 'phone') return !PHONE.test(value.replace(/[\s-]/g, ''));
  if (el.type === 'email' && value) return !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  return false;
}
const WHY = {
  phone: 'कृपया 10 अंकों का सही मोबाइल नंबर लिखें।',
  amount_range: 'कृपया लोन राशि चुनें।',
  consent: 'कृपया संपर्क की सहमति वाले बॉक्स पर टिक करें।',
  email: 'ईमेल सही नहीं है।',
};

// Multi-step forms: one step at a time, each step checked before the next.
for (const form of $$('.lead-form')) {
  const message = $('.msg', form);
  const steps = $$('.stp', form).filter((f) => f.parentElement === form);
  const dots = $$('.wz li', form);
  const bar = $('.wz b', form);
  const next = $('.next', form);
  const back = $('.back-btn', form);
  const button = $('button[type="submit"]', form);
  const label = button.innerHTML;
  let at = 0;
  const say = (text, kind) => {
    message.className = `msg ${kind}`;
    message.textContent = text;
  };
  const fieldsOf = (root) =>
    [...root.querySelectorAll('input, select, textarea')].filter((el) => el.name && el.name !== 'website' && !el.name.startsWith('cf-'));
  function check(root) {
    const fields = fieldsOf(root);
    const bad = fields.filter(invalid);
    fields.forEach((el) => (el.type === 'radio' ? null : el.setAttribute('aria-invalid', String(bad.includes(el)))));
    $('.chips', root)?.classList.toggle('bad', bad.some((el) => el.type === 'radio'));
    return bad;
  }
  function go(n, focus = true) {
    const backwards = n < at;
    at = n;
    steps.forEach((s, i) => {
      s.classList.toggle('on', i === n);
      s.classList.toggle('back', i === n && backwards);
    });
    dots.forEach((d, i) => {
      d.classList.toggle('on', i === n);
      d.classList.toggle('dn', i < n);
    });
    if (bar) bar.style.width = `calc((100% - 44px) * ${n / Math.max(1, steps.length - 1)})`;
    back.hidden = n === 0;
    next.hidden = n === steps.length - 1;
    button.hidden = n !== steps.length - 1;
    if (focus) fieldsOf(steps[n])[0]?.focus({ preventScroll: true });
  }
  form.goStep = go;
  if (steps.length > 1) go(0, false);

  next.addEventListener('click', () => {
    const bad = check(steps[at]);
    if (bad.length) {
      say(WHY[bad[0].name] || 'कृपया लाल निशान वाले खाने भरें।', 'bad');
      bad[0].focus();
      return;
    }
    say('', '');
    go(at + 1);
  });
  back.addEventListener('click', () => {
    say('', '');
    go(at - 1);
  });
  // Enter in a text field moves to the next step instead of sending the form early.
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && at < steps.length - 1) {
      e.preventDefault();
      next.click();
    }
  });
  form.addEventListener('input', (e) => {
    e.target.removeAttribute('aria-invalid');
    if (e.target.type === 'radio') $('.chips', form)?.classList.remove('bad');
    if (message.classList.contains('bad')) say('', '');
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (at < steps.length - 1) return next.click();
    const bad = check(form);
    if (bad.length) {
      const where = steps.findIndex((s) => s.contains(bad[0]));
      if (where > -1 && where !== at) go(where, false);
      say(WHY[bad[0].name] || 'कृपया लाल निशान वाले खाने भरें।', 'bad');
      bad[0].focus();
      return;
    }

    const body = Object.fromEntries(new FormData(form));
    body.type = form.dataset.type;
    body.consent = form.elements.consent.checked;
    body.turnstile = body['cf-turnstile-response'] || '';
    delete body['cf-turnstile-response'];
    button.disabled = true;
    button.textContent = 'भेजा जा रहा है…';
    say('', '');
    try {
      const res = await fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.msg || '');
      form.reset();
      go(0, false);
      form.classList.add('done');
      const name = body.name.split(' ')[0];
      message.className = 'msg ok';
      message.replaceChildren();
      const title = document.createElement('b');
      title.textContent = `धन्यवाद ${name} जी! आपका अनुरोध मिल गया है।`;
      const text = document.createElement('span');
      text.textContent =
        form.dataset.type === 'loan'
          ? ` क्रमांक: ${data.ref || '-'}। हमारी टीम जल्द ही आपको कॉल करेगी। कृपया किसी को कोई भुगतान या OTP न दें।`
          : ` क्रमांक: ${data.ref || '-'}। चुने जाने पर हमारी टीम आपसे संपर्क करेगी।`;
      const wa = document.createElement('a');
      wa.href = `https://wa.me/919457341290?text=${encodeURIComponent(`नमस्ते, मैंने वेबसाइट पर पूछताछ भेजी है। क्रमांक: ${data.ref || ''}`)}`;
      wa.target = '_blank';
      wa.rel = 'noopener';
      wa.textContent = 'WhatsApp पर भी बताएँ';
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'again';
      again.textContent = 'दूसरी जानकारी भेजें';
      again.addEventListener('click', () => {
        form.classList.remove('done');
        say('', '');
        go(0);
      });
      message.append(title, text, wa, again);
      message.scrollIntoView({ block: 'center', behavior: motionOK ? 'smooth' : 'auto' });
      window.turnstile?.reset?.();
    } catch (err) {
      say(err.message || 'अनुरोध नहीं भेजा जा सका। कृपया 94573 41290 पर कॉल करें।', 'bad');
    } finally {
      button.disabled = false;
      button.innerHTML = label;
    }
  });
}
