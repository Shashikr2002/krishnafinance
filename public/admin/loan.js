// Loan money steps, used by the server and by the admin demo.
// Amounts and refund rules are the ones published on the website (fee table and refund policy).
export const APP_FEE = 3500;
export const MIN_LOAN = 300000;
export const MAX_LOAN = 5000000;
export const REASONS = {
  guarantor: 'गारंटर ने गारंटी वापस ली',
  mortgage: 'पंजीकृत बंधक नहीं हो पाया',
  applicant: 'आवेदक ने खुद मना किया',
  other: 'अन्य कारण',
};

export const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

// 3% processing fee and 18% GST on that fee.
export function fees(amount) {
  const fee = Math.round(amount * 0.03);
  const gst = Math.round(fee * 0.18);
  return { amount, fee, gst, total: fee + gst };
}

// Refund when the loan is cancelled: { fixed: n } is decided by the policy, { max: n } by the company.
export function refundRule(loan, reason) {
  const proc = loan.proc_fee ? loan.approved.fee : 0;
  if (reason === 'guarantor' || reason === 'mortgage') return { fixed: Math.round(proc * 0.3) };
  const paid = (loan.proc_fee ? loan.approved.total : 0) + (loan.app_fee ? APP_FEE : 0);
  if (reason === 'applicant') return loan.proc_fee ? { max: loan.approved.total } : { fixed: 0 };
  return { max: paid };
}

export function stage(loan) {
  if (!loan) return '';
  if (loan.refunded) return 'रिफंड भेज दिया';
  if (loan.cancelled) return loan.cancelled.refund ? 'रद्द · रिफंड बाकी' : 'रद्द';
  if (loan.proc_fee) return 'प्रोसेसिंग फीस मिली';
  if (loan.approved) return 'स्वीकृत · फीस बाकी';
  if (loan.app_fee) return 'आवेदन शुल्क जाँचा';
  return '';
}

const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const fail = (message) => {
  throw new Error(message);
};
const utrOf = (v) => {
  const utr = text(v, 30).replace(/\s/g, '');
  return /^[A-Za-z0-9]{6,30}$/.test(utr) ? utr : fail('कृपया सही UTR / ट्रांज़ैक्शन नंबर लिखें (कम से कम 6 अक्षर)।');
};

// One step on a loan lead. Returns the new { details, status }; throws a message for the user.
export function loanStep(lead, body, by, at = new Date().toISOString()) {
  if (lead.type !== 'loan') fail('यह कदम सिर्फ़ लोन आवेदन के लिए है।');
  const { log = [], stack = [], ...now } = lead.details?.loan || {};
  let next = { ...now };
  let status = lead.status;
  let note = '';
  const open = () => {
    if (next.cancelled) fail('यह लोन रद्द हो चुका है।');
  };

  if (body.action === 'undo') {
    const last = stack.at(-1) || fail('वापस लेने के लिए कोई कदम नहीं है।');
    return {
      status: last.status,
      details: { ...lead.details, loan: { ...last.state, stack: stack.slice(0, -1), log: [...log, { at, by, text: 'पिछला कदम वापस लिया' }] } },
    };
  }
  if (body.action === 'app_fee') {
    open();
    if (next.app_fee) fail('आवेदन शुल्क पहले ही जाँचा जा चुका है।');
    next.app_fee = { utr: utrOf(body.utr), at };
    note = `आवेदन शुल्क ${rupees(APP_FEE)} जाँचा (UTR ${next.app_fee.utr})`;
  } else if (body.action === 'approve') {
    open();
    if (!next.app_fee) fail('पहले आवेदन शुल्क जाँचें।');
    if (next.approved) fail('लोन पहले ही स्वीकृत है।');
    const amount = Math.round(Number(body.amount));
    if (!(amount >= MIN_LOAN && amount <= MAX_LOAN)) fail('स्वीकृत राशि ₹3 लाख से ₹50 लाख के बीच हो।');
    next.approved = { ...fees(amount), at };
    status = 'in_progress';
    note = `${rupees(amount)} स्वीकृत, देय फीस ${rupees(next.approved.total)}`;
  } else if (body.action === 'proc_fee') {
    open();
    if (!next.approved) fail('पहले लोन स्वीकृत करें।');
    if (next.proc_fee) fail('प्रोसेसिंग फीस पहले ही जाँची जा चुकी है।');
    next.proc_fee = { utr: utrOf(body.utr), at };
    status = 'converted';
    note = `प्रोसेसिंग फीस ${rupees(next.approved.total)} जाँची (UTR ${next.proc_fee.utr})`;
  } else if (body.action === 'cancel') {
    open();
    const reason = Object.hasOwn(REASONS, body.reason) ? body.reason : fail('कृपया रद्द करने का कारण चुनें।');
    const remark = text(body.note, 300);
    if (reason === 'other' && remark.length < 3) fail('कृपया कारण लिखें।');
    const rule = refundRule(next, reason);
    let refund = rule.fixed;
    if (refund === undefined) {
      refund = Math.round(Number(body.refund || 0));
      if (!(refund >= 0 && refund <= rule.max)) fail(`रिफंड ₹0 से ${rupees(rule.max)} के बीच हो।`);
    }
    next.cancelled = { reason, note: remark, refund, at };
    status = 'rejected';
    note = `लोन रद्द: ${REASONS[reason]}, रिफंड ${rupees(refund)}`;
  } else if (body.action === 'refunded') {
    if (!next.cancelled?.refund) fail('इस लोन में कोई रिफंड बाकी नहीं है।');
    if (next.refunded) fail('रिफंड पहले ही दर्ज है।');
    next.refunded = { utr: utrOf(body.utr), at };
    note = `रिफंड ${rupees(next.cancelled.refund)} भेजा (UTR ${next.refunded.utr})`;
  } else {
    fail('यह कदम मान्य नहीं है।');
  }
  return {
    status,
    details: { ...lead.details, loan: { ...next, stack: [...stack, { state: now, status: lead.status }], log: [...log, { at, by, text: note }] } },
  };
}
