// SKFS admin panel (Hindi). All lead text is written with textContent, never as HTML.
import { xlsxBlob } from '/admin/xlsx.js';
import { timeline } from '/admin/history.js';
import { APP_FEE, REASONS, MIN_LOAN, MAX_LOAN, fees, refundRule, rupees, stage } from '/admin/loan.js';

const $ = (s) => document.querySelector(s);
const LOAN_STATUS = { new: 'नई', contacted: 'संपर्क हुआ', in_progress: 'प्रक्रिया में', converted: 'सफल', rejected: 'बंद / अस्वीकृत' };
const JOB_STATUS = { new: 'नया', shortlisted: 'शॉर्टलिस्ट', interview: 'इंटरव्यू', selected: 'चयनित', rejected: 'अस्वीकृत' };
const STATUS = { ...LOAN_STATUS, ...JOB_STATUS, new: 'नई / नया', rejected: 'बंद / अस्वीकृत' };
const statusFor = (type) => (type === 'job' ? JOB_STATUS : LOAN_STATUS);
const ROLE = { admin: 'एडमिन', staff: 'स्टाफ' };
const SYNC = { ok: 'जुड़ गया', failed: 'नहीं जुड़ा', off: 'बंद' };
const INTG = { sheet: 'Google Sheet', whatsapp: 'WhatsApp ऑटो-मैसेज (Meta Cloud API)', voice: 'ऑटो कॉल (Exotel)', email: 'ईमेल सूचना (Resend)' };
const PAGE = 25;

let leads = [];
let view = 'all';
let page = 0;
let current = null;
let status = { integrations: {} };

const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const ref = (l) => `SK-${l.id.slice(0, 8).toUpperCase()}`;
// The number the applicant is shown on the website (SK... loan, JB... job).
const applicationNo = (l) => /आवेदन क्रमांक: (\w+)/.exec(l.details?.message || '')?.[1] || '';
const date = (iso) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const extra = (l) => (l.type === 'job' ? l.details?.role || '' : l.amount_range || '');
let toastTimer;
function toast(text, bad = false) {
  const t = $('#toast');
  // An open modal sits above the page, so show the message inside it.
  const host = document.querySelector('dialog[open]') || document.body;
  if (t.parentElement !== host) host.append(t);
  t.textContent = text;
  t.className = bad ? 'show bad' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 3500);
}

async function api(path, method = 'GET', body, background = false) {
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (background) headers['x-background'] = '1'; // auto refresh: does not keep an idle session alive
  const res = await fetch(`/api/admin${path}`, {
    method,
    headers,
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') showLogin();
  if (res.status === 403 && /नया पासवर्ड/.test(data.msg || '')) askPassword(true);
  if (!res.ok) throw new Error(res.status === 401 && path !== '/login' ? 'कृपया लॉगिन करें।' : data.msg || 'अनुरोध पूरा नहीं हुआ।');
  return data;
}

let me = {};

function showLogin() {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  leads = [];
  $('#rows').replaceChildren();
  $('#dashview').replaceChildren();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#username').focus();
}

// Signed-in person: name in the sidebar, admin-only controls hidden for staff.
let user = null;
function applyUser(u) {
  user = u;
  const admin = user.role === 'admin';
  $('#whoname').textContent = user.name || user.username;
  $('#whorole').textContent = `${user.username} · ${ROLE[user.role] || ''}`;
  $('#usersbtn').hidden = !admin;
  document.querySelector('[data-view="settings"]').hidden = !admin;
  for (const id of ['#xlsx', '#csv', '#delete']) $(id).hidden = !admin;
  if (!admin && ['settings', 'users'].includes(view)) document.querySelector('[data-view="all"]').click();
  if (user.must_change) askPassword(true);
}

// Idle logout in the browser too (the server ends the session on its own as well).
let lastActive = Date.now();
['click', 'keydown', 'pointermove', 'scroll', 'touchstart'].forEach((ev) => addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true }));
setInterval(async () => {
  if ($('#app').hidden || !me.idle_minutes) return;
  if (Date.now() - lastActive > me.idle_minutes * 60_000) {
    await api('/logout', 'POST', {}).catch(() => {});
    showLogin();
    $('#login .err').textContent = `${me.idle_minutes} मिनट कुछ न करने पर आप अपने आप लॉगआउट हो गए। दोबारा लॉगिन करें।`;
  }
}, 30_000);

async function load(background = false) {
  const [list, st] = await Promise.all([api('/leads', 'GET', undefined, background), api('/status', 'GET', undefined, background)]);
  leads = list.leads;
  status = st;
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#novault').hidden = st.encryption !== false;
  const badge = $('#sheetbadge');
  badge.hidden = false;
  badge.textContent = st.integrations.sheet ? 'Google Sheet: चालू' : 'Google Sheet: बंद';
  badge.className = `sheetbadge ${st.integrations.sheet ? 'on' : ''}`;
  if (!background) applyUser(me.user);
  render();
}

function filtered() {
  const q = $('#search').value.trim().toLowerCase();
  const st = $('#status').value;
  const days = Number($('#range').value);
  const since = days ? new Date(new Date().setHours(0, 0, 0, 0) - (days - 1) * 864e5) : null;
  return leads.filter(
    (l) =>
      (view === 'all' || l.type === view) &&
      (!st || l.status === st) &&
      (!since || new Date(l.created_at) >= since) &&
      (!q || `${l.name} ${l.phone} ${l.city} ${l.state || ''} ${ref(l)} ${applicationNo(l)}`.toLowerCase().includes(q)),
  );
}

// Show the lead list filtered to what was clicked on the dashboard.
function jump(type, st = '', days = '') {
  $('#search').value = '';
  $('#range').value = days;
  document.querySelector(`[data-view="${type}"]`).click();
  $('#status').value = st;
  render();
}

function renderDash() {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const within = (l, days) => new Date(l.created_at) >= midnight - (days - 1) * 864e5;
  const row = (label, value, go) => {
    const node = el(go ? 'button' : 'div', null, 'count');
    node.append(el('span', label), el('b', value));
    if (go) node.onclick = go;
    return node;
  };
  const panel = (title, ...rows) => {
    const node = el('div', null, 'panel');
    node.append(el('h2', title), ...rows);
    return node;
  };
  const byStatus = (type, title, labels) => {
    const list = leads.filter((l) => l.type === type);
    return panel(`${title} (${list.length})`, ...Object.entries(labels).map(([v, label]) => row(label, list.filter((l) => l.status === v).length, () => jump(type, v))));
  };

  const days = [...Array(7)].map((_, i) => {
    const day = new Date(midnight - (6 - i) * 864e5);
    return [day.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }), leads.filter((l) => new Date(l.created_at).toDateString() === day.toDateString()).length];
  });
  const top = Math.max(1, ...days.map(([, n]) => n));
  const bars = days.map(([label, n]) => {
    const node = el('div', null, 'bar');
    const track = el('span');
    const fill = el('i');
    fill.style.width = `${(n / top) * 100}%`;
    track.append(fill);
    node.append(el('span', label), track, el('b', n));
    return node;
  });

  const panels = [
    panel('नई पूछताछ',
      row('आज', leads.filter((l) => within(l, 1)).length, () => jump('all', '', '1')),
      row('पिछले 7 दिन', leads.filter((l) => within(l, 7)).length, () => jump('all', '', '7')),
      row('पिछले 30 दिन', leads.filter((l) => within(l, 30)).length, () => jump('all', '', '30')),
      row('कुल', leads.length, () => jump('all'))),
    panel('रोज़ का हिसाब (7 दिन)', ...bars),
    byStatus('loan', 'लोन', LOAN_STATUS),
    byStatus('job', 'नौकरी', JOB_STATUS),
  ];
  if (user?.role === 'admin') {
    const loans = leads.map((l) => l.details?.loan).filter(Boolean);
    const total = (list, pick) => rupees(list.reduce((sum, x) => sum + pick(x), 0));
    const line = (label, list, pick) => row(`${label} (${list.length})`, total(list, pick));
    panels.push(panel('लोन का पैसा',
      line('आवेदन शुल्क मिला', loans.filter((x) => x.app_fee), () => APP_FEE),
      line('स्वीकृत लोन', loans.filter((x) => x.approved && !x.cancelled), (x) => x.approved.amount),
      line('प्रोसेसिंग फीस बाकी', loans.filter((x) => x.approved && !x.proc_fee && !x.cancelled), (x) => x.approved.total),
      line('प्रोसेसिंग फीस मिली', loans.filter((x) => x.proc_fee), (x) => x.approved.total),
      line('रिफंड बाकी', loans.filter((x) => x.cancelled?.refund && !x.refunded), (x) => x.cancelled.refund),
      line('रिफंड भेजा', loans.filter((x) => x.refunded), (x) => x.cancelled.refund)));
  }
  const grid = el('div', null, 'cols');
  grid.append(...panels);
  $('#dashview').replaceChildren(grid);
}

function render() {
  if (view === 'settings') return;
  if (view === 'dash') return renderDash();
  const scope = leads.filter((l) => view === 'all' || l.type === view);
  const today = new Date().toDateString();
  const cards = [
    ['कुल', scope.length],
    ['आज', scope.filter((l) => new Date(l.created_at).toDateString() === today).length],
    ['नई (कॉल बाकी)', scope.filter((l) => l.status === 'new').length],
    [view === 'job' ? 'चयनित' : 'सफल / चयनित', scope.filter((l) => l.status === 'converted' || l.status === 'selected').length],
  ];
  $('#kpis').replaceChildren(
    ...cards.map(([label, value]) => {
      const card = el('div');
      card.append(el('b', value), el('span', label));
      return card;
    }),
  );

  const list = filtered();
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  page = Math.min(page, pages - 1);
  const rows = list.slice(page * PAGE, (page + 1) * PAGE).map((l) => {
    const tr = el('tr');
    const name = el('button', l.name, 'link');
    name.onclick = () => open(l);
    const first = el('td');
    first.append(name);
    const st = el('td');
    st.append(el('span', statusFor(l.type)[l.status] || STATUS[l.status], `chip ${l.status}`));
    if (stage(l.details?.loan)) st.append(el('span', stage(l.details.loan), 'stage'));
    const sheet = el('td');
    const s = l.sync?.sheet || 'off';
    sheet.append(el('span', SYNC[s] || s, `sync ${s}`));
    const acts = el('td');
    const box = el('div', null, 'rowacts');
    const edit = el('button', 'बदलें', 'ghost');
    edit.onclick = () => openForm(l);
    box.append(edit);
    if (user?.role === 'admin') {
      const del = el('button', 'हटाएँ', 'ghost danger');
      del.onclick = () => removeLead(l);
      box.append(del);
    }
    acts.append(box);
    tr.append(
      el('td', date(l.created_at)), el('td', ref(l), 'mono'), first, el('td', l.phone),
      el('td', [l.city, l.state].filter(Boolean).join(', ')), el('td', l.type === 'job' ? 'नौकरी' : 'लोन'), el('td', extra(l)), st, sheet, acts,
    );
    return tr;
  });
  if (!rows.length) {
    const tr = el('tr');
    const td = el('td', leads.length ? 'इस फ़िल्टर में कोई लीड नहीं।' : 'अभी कोई लीड नहीं आई है। वेबसाइट का फ़ॉर्म भरते ही यहाँ दिखेगी।', 'empty');
    td.colSpan = 10;
    tr.append(td);
    rows.push(tr);
  }
  $('#rows').replaceChildren(...rows);
  $('#page').textContent = `पेज ${page + 1} / ${pages} · ${list.length} लीड`;
  $('#prev').disabled = page === 0;
  $('#next').disabled = page >= pages - 1;
}

function syncBox(lead) {
  const box = $('#dsync');
  box.replaceChildren(el('b', 'ऑटो सिंक'));
  const s = lead.sync || {};
  const ul = el('ul');
  for (const key of ['sheet', 'whatsapp', 'voice', 'email']) {
    const li = el('li');
    li.append(el('span', INTG[key]), el('span', SYNC[s[key]] || 'बाकी', `sync ${s[key] || 'off'}`));
    ul.append(li);
  }
  const retry = el('button', 'दोबारा सिंक करें', 'ghost');
  retry.type = 'button';
  retry.onclick = async () => {
    retry.disabled = true;
    try {
      const r = await api(`/leads/${lead.id}/sync`, 'POST', {});
      lead.sync = r.sync;
      syncBox(lead);
      toast(r.sync.sheet === 'ok' ? 'Sheet में जुड़ गया।' : r.sync.sheet === 'off' ? 'Google Sheet अभी बंद है (सेटिंग्स देखें)।' : 'Sheet में नहीं जुड़ा, सेटिंग्स जाँचें।', r.sync.sheet === 'failed');
      render();
    } catch (e) {
      toast(e.message, true);
    } finally {
      retry.disabled = false;
    }
  };
  box.append(ul, retry);
}

// Loan money steps: what is recorded so far, then the next action (admin only).
function loanBox(lead) {
  const box = $('#dloan');
  box.hidden = lead.type !== 'loan';
  if (box.hidden) return;
  const loan = lead.details?.loan || {};
  box.replaceChildren(el('b', `लोन प्रक्रिया: ${stage(loan) || 'आवेदन शुल्क जाँच बाकी'}`));
  const rows = [
    loan.app_fee && ['आवेदन शुल्क', `${rupees(APP_FEE)} · UTR ${loan.app_fee.utr}`],
    loan.approved && ['स्वीकृत राशि', rupees(loan.approved.amount)],
    loan.approved && ['प्रोसेसिंग फीस', `${rupees(loan.approved.fee)} + GST ${rupees(loan.approved.gst)} = ${rupees(loan.approved.total)}`],
    loan.proc_fee && ['फीस मिली', `UTR ${loan.proc_fee.utr}`],
    loan.cancelled && ['रद्द का कारण', [REASONS[loan.cancelled.reason], loan.cancelled.note].filter(Boolean).join(' · ')],
    loan.cancelled && ['रिफंड', rupees(loan.cancelled.refund)],
    loan.refunded && ['रिफंड भेजा', `UTR ${loan.refunded.utr}`],
  ].filter(Boolean);
  const dl = el('dl');
  dl.append(...rows.flatMap(([k, v]) => [el('dt', k), el('dd', v)]));
  box.append(dl);

  const admin = user?.role === 'admin';
  if (!admin) box.append(el('p', 'पैसे से जुड़े कदम सिर्फ़ एडमिन कर सकता है।', 'help'));

  const send = async (body) => {
    try {
      const r = await api(`/leads/${lead.id}/loan`, 'POST', body);
      Object.assign(lead, r.lead);
      open(lead);
      render();
      toast('दर्ज हो गया।');
    } catch (e) {
      toast(e.message, true);
    }
  };
  const field = (form, label, input) => {
    const wrap = el('label', label);
    wrap.append(input);
    form.append(wrap);
    return input;
  };
  const input = (attrs) => Object.assign(el('input'), attrs);
  const step = (title, build) => {
    const form = el('form');
    const read = build(form);
    form.append(el('button', title));
    form.onsubmit = (e) => {
      e.preventDefault();
      send(read());
    };
    box.append(form);
  };
  const utrStep = (title, action, value = '') =>
    step(title, (form) => {
      const utr = field(form, 'UTR / ट्रांज़ैक्शन नंबर', input({ required: true, maxLength: 30, value }));
      return () => ({ action, utr: utr.value });
    });

  if (admin && !loan.cancelled) {
    if (!loan.app_fee) utrStep(`आवेदन शुल्क ${rupees(APP_FEE)} मिल गया`, 'app_fee', /UPI UTR: (\w+)/.exec(lead.details?.message || '')?.[1] || '');
    else if (!loan.approved) {
      step('लोन स्वीकृत करें', (form) => {
        const asked = Number(String(lead.amount_range || '').replace(/[₹,]/g, '')) || '';
        const amount = field(form, 'स्वीकृत राशि (₹)', input({ type: 'number', required: true, min: MIN_LOAN, max: MAX_LOAN, value: asked }));
        const sum = el('p', '', 'help');
        const show = () => {
          const f = fees(Number(amount.value) || 0);
          sum.textContent = `प्रोसेसिंग फीस ${rupees(f.fee)} + GST ${rupees(f.gst)} = ${rupees(f.total)}`;
        };
        amount.oninput = show;
        show();
        form.append(sum);
        return () => ({ action: 'approve', amount: amount.value });
      });
    } else if (!loan.proc_fee) utrStep(`प्रोसेसिंग फीस ${rupees(loan.approved.total)} मिल गई`, 'proc_fee');

    const toggle = el('button', 'लोन रद्द करें', 'ghost');
    toggle.type = 'button';
    toggle.onclick = () => {
      toggle.remove();
      step('रद्द पक्का करें', (form) => {
        const reason = field(form, 'कारण', el('select'));
        reason.append(...Object.entries(REASONS).map(([v, label]) => new Option(label, v)));
        const note = field(form, 'टिप्पणी', input({ maxLength: 300 }));
        const refund = field(form, 'रिफंड राशि (₹)', input({ type: 'number', min: 0 }));
        const show = () => {
          const rule = refundRule(loan, reason.value);
          refund.readOnly = rule.fixed !== undefined;
          refund.value = rule.fixed ?? 0;
          refund.max = rule.fixed ?? rule.max;
        };
        reason.onchange = show;
        show();
        return () => ({ action: 'cancel', reason: reason.value, note: note.value, refund: refund.value });
      });
    };
    box.append(toggle);
  } else if (admin && loan.cancelled?.refund && !loan.refunded) utrStep(`रिफंड ${rupees(loan.cancelled.refund)} भेज दिया`, 'refunded');

  if (admin && loan.stack?.length) {
    const undo = el('button', 'पिछला कदम वापस लें', 'ghost');
    undo.type = 'button';
    undo.onclick = () => confirm('आख़िरी कदम वापस लेना है?') && send({ action: 'undo' });
    box.append(undo);
  }
}

// Full numbers and documents (admin only). The server writes every look into the history.
function vaultBox(lead) {
  const box = $('#dvault');
  box.replaceChildren();
  box.hidden = user?.role !== 'admin' || !lead.details?.secure;
  if (box.hidden) return;
  const show = el('button', 'पूरा पैन / खाता नंबर देखें', 'ghost');
  show.type = 'button';
  const dl = el('dl');
  const docs = el('ul');
  box.append(el('b', 'सुरक्षित जानकारी (एन्क्रिप्टेड)'), show, dl, docs);

  show.onclick = async () => {
    try {
      const r = await api(`/leads/${lead.id}/reveal`, 'POST', {});
      if (current !== lead) return;
      const rows = [['पैन', r.pan], ['खाता संख्या', r.account]].filter(([, v]) => v);
      dl.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', k), el('dd', v, 'mono')]));
      show.hidden = true;
      lead.details = r.lead.details;
      historyBox(lead);
    } catch (e) {
      toast(e.message, true);
    }
  };
  const save = async (file) => {
    try {
      const res = await fetch(`/api/admin/leads/${lead.id}/files/${file.key}`);
      if (res.status === 401) showLogin();
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).msg || 'डाउनलोड नहीं हुआ।');
      download(await res.blob(), /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || file.key);
      const fresh = (await api('/leads')).leads.find((l) => l.id === lead.id);
      if (fresh && current === lead) {
        lead.details = fresh.details;
        historyBox(lead);
      }
    } catch (e) {
      toast(e.message, true);
    }
  };
  api(`/leads/${lead.id}/files`)
    .then(({ files }) => {
      if (!files.length) return docs.append(el('li', 'कोई दस्तावेज़ अपलोड नहीं हुआ।'));
      docs.append(...files.map((file) => {
        const li = el('li');
        const get = el('button', 'डाउनलोड', 'ghost');
        get.type = 'button';
        get.onclick = () => save(file);
        li.append(el('span', `${file.label} (${Math.max(1, Math.round(file.size / 1024))} KB)`), get);
        return li;
      }));
    })
    .catch((e) => docs.append(el('li', e.message)));
}

function historyBox(lead) {
  const ul = el('ul', null, 'timeline');
  ul.append(
    ...timeline(lead).map((x) => {
      const li = el('li', x.text);
      li.append(el('small', `${date(x.at)} · ${x.by}`));
      return li;
    }),
  );
  $('#dhistory').replaceChildren(el('b', 'इतिहास'), ul);
}

function open(lead) {
  current = lead;
  $('#dname').textContent = lead.name;
  $('#dcall').href = `tel:+91${lead.phone}`;
  $('#dwa').href = `https://wa.me/91${lead.phone}`;
  const info = [
    ['क्रमांक', ref(lead)], ['मोबाइल', lead.phone], ['ईमेल', lead.email], ['शहर', lead.city], ['राज्य', lead.state],
    ['लोन राशि', lead.amount_range], ['उद्देश्य', lead.details?.purpose], ['पद', lead.details?.role],
    ['अनुभव', lead.details?.experience], ['संदेश', lead.details?.message], ['सहमति', lead.consent ? 'हाँ' : ''],
    ['स्रोत', lead.source === 'admin' ? 'एडमिन' : 'वेबसाइट'], ['प्राप्त', date(lead.created_at)],
  ].filter(([, v]) => v);
  $('#dinfo').replaceChildren(...info.flatMap(([k, v]) => [el('dt', k), el('dd', v)]));
  loanBox(lead);
  vaultBox(lead);
  syncBox(lead);
  historyBox(lead);
  $('#dstatus').replaceChildren(...Object.entries(statusFor(lead.type)).map(([v, label]) => new Option(label, v)));
  $('#dstatus').value = lead.status;
  $('#dnotes').value = lead.notes || '';
  if (!$('#detail').open) $('#detail').showModal();
}

// ---------- export ----------
const HEAD = ['तारीख', 'क्रमांक', 'प्रकार', 'नाम', 'मोबाइल', 'ईमेल', 'शहर', 'राज्य', 'लोन राशि', 'उद्देश्य', 'पद', 'अनुभव', 'संदेश', 'स्टेटस', 'नोट्स', 'स्रोत', 'Sheet', 'लोन चरण', 'स्वीकृत राशि', 'फीस + GST', 'रिफंड'];
const exportRows = () =>
  filtered().map((l) => [
    new Date(l.created_at).toLocaleString('en-IN'), ref(l), l.type === 'job' ? 'नौकरी' : 'लोन', l.name, l.phone, l.email, l.city, l.state,
    l.amount_range, l.details?.purpose, l.details?.role, l.details?.experience, l.details?.message, statusFor(l.type)[l.status] || STATUS[l.status], l.notes,
    l.source, SYNC[l.sync?.sheet] || '', stage(l.details?.loan), l.details?.loan?.approved?.amount, l.details?.loan?.approved?.total, l.details?.loan?.cancelled?.refund,
  ]);
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// A leading = + - @ would be run as a formula by Excel, so it gets a quote in front.
const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
const exportName = (ext) => `skfs-leads-${new Date().toISOString().slice(0, 10)}.${ext}`;
$('#csv').onclick = () => {
  const csv = [HEAD, ...exportRows()].map((r) => r.map(cell).join(',')).join('\r\n');
  download(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }), exportName('csv'));
  toast('CSV डाउनलोड हो गई।');
};
$('#xlsx').onclick = () => {
  download(xlsxBlob('Leads', [HEAD, ...exportRows()]), exportName('xlsx'));
  toast('Excel फ़ाइल डाउनलोड हो गई।');
};

// ---------- settings ----------
async function loadSettings() {
  try {
    const s = await api('/settings');
    $('#sheeturl').value = s.sheet_url;
    $('#saemail').textContent = s.service_email || '—';
    $('#copysa').hidden = !s.service_email;
    $('#nosa').hidden = Boolean(s.service_email);
    $('#envsheet').hidden = !s.env_sheet;
    $('#feedstate').textContent = s.feed ? 'चालू' : 'बंद (SHEET_FEED_KEY सेट नहीं)';
    const ul = $('#integrations');
    ul.replaceChildren(
      ...Object.entries(INTG).map(([k, label]) => {
        const li = el('li');
        const on = status.integrations?.[k];
        li.append(el('span', label), el('span', on ? 'चालू' : 'बंद', `sync ${on ? 'ok' : 'off'}`));
        return li;
      }),
    );
  } catch (e) {
    toast(e.message, true);
  }
}
const sheetMsg = (text, bad) => {
  $('#sheetmsg').textContent = text;
  $('#sheetmsg').className = bad ? 'err' : 'okmsg';
};
$('#sheetform').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('/settings', 'PUT', { sheet_url: $('#sheeturl').value.trim() });
    await load();
    await loadSettings();
    sheetMsg($('#sheeturl').value.trim() ? 'लिंक सेव हो गया। अब “कनेक्शन जाँचें” दबाएँ।' : 'लिंक हटा दिया गया।');
  } catch (err) {
    sheetMsg(err.message, true);
  }
};
$('#testsheet').onclick = async () => {
  sheetMsg('जाँच हो रही है…');
  try {
    const r = await api('/settings/test', 'POST', {});
    sheetMsg(`जुड़ गया: “${r.title}”। नई लीड अब इस Sheet में भी आएँगी।`);
  } catch (err) {
    sheetMsg(err.message, true);
  }
};
$('#copysa').onclick = () => navigator.clipboard?.writeText($('#saemail').textContent).then(() => toast('ईमेल कॉपी हो गया।'));

// ---------- wiring ----------
// Status filter follows the view: loan steps, job steps, or all of them.
function statusFilter() {
  const list = view === 'job' ? JOB_STATUS : view === 'loan' ? LOAN_STATUS : STATUS;
  const keep = $('#status').value;
  $('#status').replaceChildren(new Option('सभी स्टेटस', ''), ...Object.entries(list).map(([v, label]) => new Option(label, v)));
  $('#status').value = list[keep] ? keep : '';
}
statusFilter();

$('#login').onsubmit = async (e) => {
  e.preventDefault();
  const err = $('#login .err');
  err.textContent = '';
  if (!$('#username').value.trim() || !$('#password').value) {
    err.textContent = 'कृपया यूज़रनेम और पासवर्ड लिखें।';
    return;
  }
  try {
    const r = await api('/login', 'POST', { username: $('#username').value.trim(), password: $('#password').value });
    $('#password').value = '';
    me = { ...me, signed: true, user: r.user };
    lastActive = Date.now();
    await load();
  } catch (error) {
    err.textContent = error.message;
  }
};

$('#logout').onclick = async () => {
  await api('/logout', 'POST', {}).catch(() => {});
  showLogin();
};

document.querySelectorAll('[data-view]').forEach((button) => {
  button.onclick = () => {
    view = button.dataset.view;
    page = 0;
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b === button));
    $('#title').textContent = button.textContent;
    $('#leadsview').hidden = ['settings', 'users', 'dash'].includes(view);
    $('#dashview').hidden = view !== 'dash';
    $('#settingsview').hidden = view !== 'settings';
    $('#usersview').hidden = view !== 'users';
    statusFilter();
    if (view === 'settings') loadSettings();
    else if (view === 'users') loadUsers();
    else render();
  };
});

$('#search').oninput = $('#status').onchange = $('#range').onchange = () => {
  page = 0;
  render();
};
$('#prev').onclick = () => { page -= 1; render(); };
$('#next').onclick = () => { page += 1; render(); };
$('#refresh').onclick = () => load().then(() => toast('अपडेट हो गया।')).catch((e) => toast(e.message, true));

$('#save').onclick = async () => {
  try {
    await api(`/leads/${current.id}`, 'PATCH', { status: $('#dstatus').value, notes: $('#dnotes').value });
    $('#detail').close();
    await load();
    toast('सेव हो गया।');
  } catch (error) {
    toast(error.message, true);
  }
};

async function removeLead(lead) {
  if (!confirm(`${lead.name} की लीड हमेशा के लिए हटानी है? यह वापस नहीं आएगी।`)) return;
  try {
    await api(`/leads/${lead.id}`, 'DELETE');
    $('#detail').close();
    await load();
    toast('लीड हटा दी गई।');
  } catch (error) {
    toast(error.message, true);
  }
}
$('#delete').onclick = () => removeLead(current);
// Full numbers do not stay on the page after the lead is closed.
$('#detail').addEventListener('close', () => $('#dvault').replaceChildren());

// One form for a new lead and for editing a saved one.
let editing = null;
function openForm(lead = null) {
  editing = lead;
  const form = $('#addform');
  form.reset();
  $('#addform .err').textContent = '';
  $('#addtitle').textContent = lead ? 'लीड बदलें' : 'नई लीड जोड़ें';
  form.querySelectorAll('.editonly').forEach((f) => (f.hidden = !lead));
  $('#messagefield').hidden = Boolean(lead);
  $('#amountfield').hidden = lead?.type === 'job';
  $('#extralabel').textContent = lead?.type === 'job' ? 'पद' : 'उद्देश्य';
  const amount = form.elements.amount_range;
  amount.querySelectorAll('[data-saved]').forEach((o) => o.remove());
  if (lead) {
    for (const k of ['name', 'phone', 'email', 'city', 'state']) form.elements[k].value = lead[k] || '';
    form.elements.extra.value = (lead.type === 'job' ? lead.details?.role : lead.details?.purpose) || '';
    const saved = lead.amount_range || '';
    if (saved && ![...amount.options].some((o) => o.value === saved)) {
      const option = new Option(saved, saved);
      option.dataset.saved = '1';
      amount.add(option);
    }
    amount.value = saved;
  }
  $('#adder').showModal();
}
$('#add').onclick = () => openForm();
$('#cancel').onclick = () => $('#adder').close();
$('#addform').onsubmit = async (e) => {
  e.preventDefault();
  const { email, state, extra: value, message, ...fields } = Object.fromEntries(new FormData(e.target));
  try {
    if (editing) await api(`/leads/${editing.id}`, 'PATCH', { ...fields, email, state, extra: value });
    else await api('/leads', 'POST', { type: 'loan', ...fields, message });
    $('#adder').close();
    await load();
    toast(editing ? 'बदलाव सेव हो गए।' : 'लीड जुड़ गई।');
  } catch (error) {
    $('#addform .err').textContent = error.message;
  }
};

// Keep the list fresh while the panel is open.
setInterval(() => !$('#app').hidden && !['settings', 'users'].includes(view) && !document.querySelector('dialog[open]') && load(true).catch(() => {}), 60_000);

// ---------- password ----------
function askPassword(forced = false) {
  const d = $('#pwdialog');
  $('#pwform').reset();
  $('#pwform .err').textContent = '';
  $('#pwforced').hidden = !forced;
  $('#pwcancel').hidden = forced;
  d.dataset.forced = forced ? '1' : '';
  if (!d.open) d.showModal();
}
$('#pwdialog').addEventListener('cancel', (e) => { if ($('#pwdialog').dataset.forced) e.preventDefault(); });
$('#pwbtn').onclick = () => {
  if (user?.owner) return toast('मालिक का पासवर्ड सर्वर सेटिंग (ADMIN_PASSWORD) से बदलता है।', true);
  askPassword(false);
};
$('#pwcancel').onclick = () => $('#pwdialog').close();
$('#pwform').onsubmit = async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const err = $('#pwform .err');
  if (f.password !== f.again) {
    err.textContent = 'दोनों नए पासवर्ड एक जैसे नहीं हैं।';
    return;
  }
  try {
    const r = await api('/password', 'POST', { current: f.current, password: f.password });
    me.user = r.user;
    $('#pwdialog').dataset.forced = '';
    $('#pwdialog').close();
    await load();
    toast('नया पासवर्ड सेव हो गया।');
  } catch (error) {
    err.textContent = error.message;
  }
};

// ---------- team users (admin) ----------
const when = (iso) => (iso ? date(iso) : '—');
async function loadUsers() {
  try {
    const { users } = await api('/users');
    $('#userrows').replaceChildren(
      ...users.map((u) => {
        const tr = el('tr');
        const roleCell = el('td');
        roleCell.append(el('span', u.owner ? 'मालिक' : ROLE[u.role], `chip ${u.owner ? 'owner' : u.role}`));
        const stateCell = el('td');
        stateCell.append(el('span', u.active ? (u.must_change ? 'चालू · पासवर्ड बनाना बाकी' : 'चालू') : 'बंद', `chip ${u.active ? 'converted' : 'off'}`));
        const acts = el('td');
        const box = el('div', null, 'rowacts');
        if (!u.owner && u.id !== user?.id) {
          const role = el('select');
          role.append(new Option('स्टाफ', 'staff'), new Option('एडमिन', 'admin'));
          role.value = u.role;
          role.setAttribute('aria-label', `${u.name} का रोल`);
          role.onchange = () => changeUser(u, { role: role.value }, `${u.name} अब ${ROLE[role.value]} है।`);
          const toggle = el('button', u.active ? 'बंद करें' : 'चालू करें', u.active ? 'ghost danger' : 'ghost');
          toggle.onclick = () => {
            if (u.active && !confirm(`${u.name} का लॉगिन बंद करना है? उनका खुला पैनल भी तुरंत बंद हो जाएगा।`)) return;
            changeUser(u, { active: !u.active }, u.active ? `${u.name} बंद कर दिया गया।` : `${u.name} फिर से चालू है।`);
          };
          const reset = el('button', 'पासवर्ड रीसेट', 'ghost');
          reset.onclick = () => confirm(`${u.name} के लिए नया एक-बार का पासवर्ड बनाना है?`) && changeUser(u, { reset: true }, 'नया पासवर्ड बन गया।');
          box.append(role, toggle, reset);
        }
        acts.append(box);
        tr.append(el('td', u.name), el('td', u.username, 'mono'), roleCell, stateCell, el('td', when(u.last_login)), acts);
        return tr;
      }),
    );
  } catch (e) {
    toast(e.message, true);
  }
}
function showTemp(u, pw) {
  $('#tempfor').textContent = `${u.name} (${u.username})`;
  $('#temppw').textContent = pw;
  $('#tempbox').hidden = false;
}
async function changeUser(u, patch, msg) {
  try {
    const r = await api(`/users/${u.id}`, 'PATCH', patch);
    if (r.temp_password) showTemp(r.user, r.temp_password);
    toast(msg);
  } catch (e) {
    toast(e.message, true);
  }
  loadUsers();
}
$('#userform').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await api('/users', 'POST', Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    showTemp(r.user, r.temp_password);
    toast('यूज़र बन गया।');
    loadUsers();
  } catch (error) {
    toast(error.message, true);
  }
};
$('#copytemp').onclick = () => navigator.clipboard?.writeText($('#temppw').textContent).then(() => toast('पासवर्ड कॉपी हो गया।'));

api('/me')
  .then((r) => {
    me = r;
    return r.signed ? load() : showLogin();
  })
  .catch((e) => {
    showLogin();
    $('#login .err').textContent = e.message;
  });
