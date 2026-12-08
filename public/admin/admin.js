// SKFS admin panel (Hindi). All lead text is written with textContent, never as HTML.
import { xlsxBlob } from '/admin/xlsx.js';

const $ = (s) => document.querySelector(s);
const STATUS = { new: 'नई', contacted: 'संपर्क हुआ', in_progress: 'प्रक्रिया में', converted: 'सफल', rejected: 'बंद / अस्वीकृत' };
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

async function api(path, method = 'GET', body) {
  const res = await fetch(`/api/admin${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') showLogin();
  if (!res.ok) throw new Error(res.status === 401 ? 'कृपया लॉगिन करें।' : data.msg || 'अनुरोध पूरा नहीं हुआ।');
  return data;
}

let me = { password_login: true, demo_login: false };

function showLogin() {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  leads = [];
  $('#rows').replaceChildren();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#pwbox').hidden = !me.password_login;
  $('#demobox').hidden = !me.demo_login;
  $('#demo-or').hidden = !me.password_login;
  (me.password_login ? $('#password') : $('#demologin')).focus();
}

async function load() {
  const [list, st] = await Promise.all([api('/leads'), api('/status')]);
  leads = list.leads;
  status = st;
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#demo').hidden = !st.demo;
  $('#demo').textContent = st.sample ? 'डेमो · नमूना डेटा (बदलाव सेव नहीं होते)' : 'DEMO · लोकल डेटा';
  const badge = $('#sheetbadge');
  badge.hidden = false;
  badge.textContent = st.integrations.sheet ? 'Google Sheet: चालू' : 'Google Sheet: बंद';
  badge.className = `sheetbadge ${st.integrations.sheet ? 'on' : ''}`;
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
      (!q || `${l.name} ${l.phone} ${l.city} ${l.state || ''} ${ref(l)}`.toLowerCase().includes(q)),
  );
}

function render() {
  if (view === 'settings') return;
  const scope = leads.filter((l) => view === 'all' || l.type === view);
  const today = new Date().toDateString();
  const cards = [
    ['कुल', scope.length],
    ['आज', scope.filter((l) => new Date(l.created_at).toDateString() === today).length],
    ['नई (कॉल बाकी)', scope.filter((l) => l.status === 'new').length],
    ['सफल', scope.filter((l) => l.status === 'converted').length],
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
    st.append(el('span', STATUS[l.status], `chip ${l.status}`));
    const sheet = el('td');
    const s = l.sync?.sheet || 'off';
    sheet.append(el('span', SYNC[s] || s, `sync ${s}`));
    tr.append(
      el('td', date(l.created_at)), el('td', ref(l), 'mono'), first, el('td', l.phone),
      el('td', [l.city, l.state].filter(Boolean).join(', ')), el('td', l.type === 'job' ? 'नौकरी' : 'लोन'), el('td', extra(l)), st, sheet,
    );
    return tr;
  });
  if (!rows.length) {
    const tr = el('tr');
    const td = el('td', leads.length ? 'इस फ़िल्टर में कोई लीड नहीं।' : 'अभी कोई लीड नहीं आई है। वेबसाइट का फ़ॉर्म भरते ही यहाँ दिखेगी।', 'empty');
    td.colSpan = 9;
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
  syncBox(lead);
  $('#dstatus').value = lead.status;
  $('#dnotes').value = lead.notes || '';
  $('#detail').showModal();
}

// ---------- export ----------
const HEAD = ['तारीख', 'क्रमांक', 'प्रकार', 'नाम', 'मोबाइल', 'ईमेल', 'शहर', 'राज्य', 'लोन राशि', 'उद्देश्य', 'पद', 'अनुभव', 'संदेश', 'स्टेटस', 'नोट्स', 'स्रोत', 'Sheet'];
const exportRows = () =>
  filtered().map((l) => [
    new Date(l.created_at).toLocaleString('en-IN'), ref(l), l.type === 'job' ? 'नौकरी' : 'लोन', l.name, l.phone, l.email, l.city, l.state,
    l.amount_range, l.details?.purpose, l.details?.role, l.details?.experience, l.details?.message, STATUS[l.status], l.notes,
    l.source, SYNC[l.sync?.sheet] || '',
  ]);
function download(blob, ext) {
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = `skfs-leads-${new Date().toISOString().slice(0, 10)}.${ext}`;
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
$('#csv').onclick = () => {
  const csv = [HEAD, ...exportRows()].map((r) => r.map(cell).join(',')).join('\r\n');
  download(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }), 'csv');
  toast('CSV डाउनलोड हो गई।');
};
$('#xlsx').onclick = () => {
  download(xlsxBlob('Leads', [HEAD, ...exportRows()]), 'xlsx');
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
for (const select of [$('#status'), $('#dstatus')]) {
  select.append(...Object.entries(STATUS).map(([value, label]) => new Option(label, value)));
}

$('#demologin').onclick = async () => {
  const err = $('#login .err');
  err.textContent = '';
  try {
    sessionStorage.removeItem('skfs-out');
    await openDemo();
  } catch (error) {
    err.textContent = error.message;
  }
};

$('#login').onsubmit = async (e) => {
  e.preventDefault();
  const err = $('#login .err');
  err.textContent = '';
  if (!$('#password').value) {
    err.textContent = 'कृपया पासवर्ड लिखें।';
    return;
  }
  try {
    await api('/login', 'POST', { password: $('#password').value });
    $('#password').value = '';
    await load();
  } catch (error) {
    err.textContent = error.message;
  }
};

$('#logout').onclick = async () => {
  await api('/logout', 'POST', {}).catch(() => {});
  sessionStorage.setItem('skfs-out', '1'); // after logout, show the login page instead of reopening the demo
  showLogin();
};

// Demo mode (ADMIN_DEMO=true): the panel opens straight away with sample data, no password.
async function openDemo() {
  await api('/demo', 'POST', {});
  return load();
}

document.querySelectorAll('[data-view]').forEach((button) => {
  button.onclick = () => {
    view = button.dataset.view;
    page = 0;
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b === button));
    $('#title').textContent = button.textContent;
    $('#leadsview').hidden = view === 'settings';
    $('#settingsview').hidden = view !== 'settings';
    if (view === 'settings') loadSettings();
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

$('#delete').onclick = async () => {
  if (!confirm(`${current.name} की लीड हमेशा के लिए हटानी है? यह वापस नहीं आएगी।`)) return;
  try {
    await api(`/leads/${current.id}`, 'DELETE');
    $('#detail').close();
    await load();
    toast('लीड हटा दी गई।');
  } catch (error) {
    toast(error.message, true);
  }
};

$('#add').onclick = () => {
  $('#addform').reset();
  $('#addform .err').textContent = '';
  $('#adder').showModal();
};
$('#cancel').onclick = () => $('#adder').close();
$('#addform').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('/leads', 'POST', { type: 'loan', ...Object.fromEntries(new FormData(e.target)) });
    $('#adder').close();
    await load();
    toast('लीड जुड़ गई।');
  } catch (error) {
    $('#addform .err').textContent = error.message;
  }
};

// Keep the list fresh while the panel is open.
setInterval(() => !$('#app').hidden && view !== 'settings' && !document.querySelector('dialog[open]') && load().catch(() => {}), 60_000);

api('/me')
  .then((r) => {
    me = r;
    if (r.signed) return load();
    if (r.demo_login && !sessionStorage.getItem('skfs-out')) return openDemo();
    return showLogin();
  })
  .catch((e) => {
    showLogin();
    $('#login .err').textContent = e.message;
  });
