// Lead history, written by the server. Kept in details.history (loan steps are in details.loan.log).
const STATUS = {
  new: 'नई', contacted: 'संपर्क हुआ', in_progress: 'प्रक्रिया में', converted: 'सफल', rejected: 'बंद / अस्वीकृत',
  shortlisted: 'शॉर्टलिस्ट', interview: 'इंटरव्यू', selected: 'चयनित',
};
const FIELDS = { name: 'नाम', phone: 'मोबाइल', email: 'ईमेल', city: 'शहर', state: 'राज्य', amount_range: 'लोन राशि' };
const MAX = 500;

// One more line in the history. Returns the patch to save.
export function addHistory(lead, by, text, patch = {}, at = new Date().toISOString()) {
  const history = [...(lead.details?.history || []), { at, by, text }].slice(-MAX);
  return { ...patch, details: { ...lead.details, ...patch.details, history } };
}

// Adds one history line for what this patch really changes. Returns the patch to save.
export function withHistory(lead, patch, by, at = new Date().toISOString()) {
  const parts = [];
  const changed = (label, from, to) => {
    if (to !== undefined && String(to) !== String(from || '')) parts.push(`${label}: ${from || '—'} → ${to || '—'}`);
  };
  if (patch.status !== undefined) changed('स्टेटस', STATUS[lead.status], STATUS[patch.status]);
  for (const [key, label] of Object.entries(FIELDS)) changed(label, lead[key], patch[key]);
  const extra = lead.type === 'job' ? 'role' : 'purpose';
  changed(lead.type === 'job' ? 'पद' : 'उद्देश्य', lead.details?.[extra], patch.details?.[extra]);
  if (patch.notes !== undefined && patch.notes !== (lead.notes || '')) parts.push(patch.notes ? `नोट: ${patch.notes.slice(0, 200)}` : 'नोट हटाया');
  return parts.length ? addHistory(lead, by, parts.join(' · '), patch, at) : patch;
}

// Everything that happened to a lead, newest first.
export function timeline(lead) {
  const created = { at: lead.created_at, by: lead.source === 'admin' ? 'एडमिन' : 'वेबसाइट', text: 'लीड बनी' };
  return [created, ...(lead.details?.history || []), ...(lead.details?.loan?.log || [])].sort((a, b) => new Date(b.at) - new Date(a.at));
}
