// Shared by the popup and the settings page.
export const api = globalThis.browser ?? globalThis.chrome;
export const $ = (id) => document.getElementById(id);

export async function ask(cmd, data = {}) {
  const res = await api.runtime.sendMessage({ cmd, ...data });
  if (!res?.ok) {
    const err = new Error(res?.error?.message ?? 'No answer from markSCW.');
    err.code = res?.error?.code;
    throw err;
  }
  return res.result;
}

export function ago(ms) {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleString();
}

const MESSAGES = {
  WRONG_PASSPHRASE: 'That passphrase is wrong.',
  AUTH: 'The server refused the username or password. For Nextcloud, use an app password.',
  OFFLINE: "Can't reach the server. Check the address and your connection.",
  NO_SYNC: 'There is no markSCW sync in that folder yet.',
  REJOIN_NEEDED: 'This browser was away for a long time and needs to rejoin.',
};

export const explain = (err) => MESSAGES[err?.code] ?? err?.message ?? String(err);

export function show(el, on) {
  el.classList.toggle('hidden', !on);
}
