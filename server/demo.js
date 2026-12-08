// Admin demo mode: sign in with one click, see SAMPLE leads only.
// Real leads are never shown in demo mode, and nothing can be changed.
// Switch on with ADMIN_DEMO=true (needs SESSION_SECRET).

const SAMPLE = [
  ['loan', 'राजेश वर्मा', 'आगरा', 'उत्तर प्रदेश', '₹10 – 25 लाख', 'व्यापार', 'new', 0.2],
  ['loan', 'सुनीता देवी', 'मथुरा', 'उत्तर प्रदेश', '₹5 – 10 लाख', 'घर निर्माण / मरम्मत', 'contacted', 0.9],
  ['job', 'अमन यादव', 'अलीगढ़', 'उत्तर प्रदेश', '', 'टेली सेल्स', 'new', 1.3],
  ['loan', 'मोहम्मद आरिफ़', 'भरतपुर', 'राजस्थान', '₹25 – 50 लाख', 'व्यापार', 'in_progress', 2.1],
  ['loan', 'प्रिया शर्मा', 'हाथरस', 'उत्तर प्रदेश', '₹3 – 5 लाख', 'शिक्षा', 'converted', 3.4],
  ['loan', 'गुरप्रीत सिंह', 'पलवल', 'हरियाणा', 'अभी तय नहीं', 'चिकित्सा', 'contacted', 4.2],
  ['job', 'नेहा गुप्ता', 'आगरा', 'उत्तर प्रदेश', '', 'ऑफिस असिस्टेंट', 'contacted', 5.0],
  ['loan', 'रामनिवास मीणा', 'धौलपुर', 'राजस्थान', '₹5 – 10 लाख', 'शादी', 'rejected', 6.5],
  ['loan', 'कविता सोलंकी', 'फ़िरोज़ाबाद', 'उत्तर प्रदेश', '₹10 – 25 लाख', 'घर निर्माण / मरम्मत', 'new', 7.1],
  ['job', 'विकास चौधरी', 'मथुरा', 'उत्तर प्रदेश', '', 'फील्ड सेल्स एग्जीक्यूटिव', 'in_progress', 8.8],
  ['loan', 'दीपक अग्रवाल', 'एटा', 'उत्तर प्रदेश', '₹25 – 50 लाख', 'व्यापार', 'converted', 11.0],
  ['loan', 'शबनम बानो', 'आगरा', 'उत्तर प्रदेश', '₹3 – 5 लाख', 'अन्य', 'new', 13.6],
];

export function demoLeads(now = Date.now()) {
  return SAMPLE.map(([type, name, city, state, amount, what, status, daysAgo], i) => {
    const job = type === 'job';
    return {
      id: `${(0x5a1c3e00 + i * 7919).toString(16)}-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      created_at: new Date(now - daysAgo * 86_400_000).toISOString(),
      type,
      name: `${name} (डेमो)`,
      phone: `90000000${String(i + 1).padStart(2, '0')}`,
      email: job && i % 2 ? `demo${i + 1}@example.com` : '',
      city,
      state,
      amount_range: job ? '' : amount,
      details: job
        ? { role: what, experience: `${(i % 4) + 1} साल` }
        : { purpose: what, message: i % 3 === 0 ? 'शाम 5 बजे के बाद कॉल करें।' : '' },
      consent: true,
      source: i === 5 ? 'admin' : 'website',
      status,
      notes: status === 'converted' ? 'डेमो नोट: दस्तावेज़ बैंक को भेजे गए।' : '',
      sync: { sheet: 'ok', whatsapp: 'off', voice: 'off', email: 'off', at: new Date(now - daysAgo * 86_400_000).toISOString() },
    };
  });
}

export const demoOn = (env) => /^(1|true|yes)$/i.test(String(env.ADMIN_DEMO || '')) && (env.SESSION_SECRET || '').length >= 32;
