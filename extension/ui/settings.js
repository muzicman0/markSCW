import { api, $, ask, ago, explain, show } from './ui.js';
import { exportHtml } from '../src/browser/bookmarks.js';

let pending = null; // storage details between step 1 and step 2
let exists = false;

function error(err) {
  $('err').textContent = err ? explain(err) : '';
  show($('err'), !!err);
}

function busy(what) {
  show($('busy'), !!what);
  $('busy-what').textContent = what ?? '';
  for (const b of document.querySelectorAll('button')) b.disabled = !!what;
}

// A bare Nextcloud address becomes its WebDAV address for this user.
function davUrl(url, user) {
  const u = new URL(url.trim());
  if (u.pathname === '/' || u.pathname === '') {
    u.pathname = `/remote.php/dav/files/${encodeURIComponent(user)}/`;
  }
  return u.toString().replace(/\/?$/, '/');
}

async function downloadBackup(browserName) {
  const html = await exportHtml();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = `markSCW-backup-${browserName}-${new Date().toISOString().slice(0, 10)}.html`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function render() {
  const s = await ask('status');
  for (const id of ['connected', 'step-storage', 'step-pass']) show($(id), false);
  if (!s.configured || !s.joined) {
    if (pending) return showPassStep(s);
    show($('step-storage'), true);
    return;
  }
  show($('connected'), true);
  $('c-browser').textContent = `${s.browser.name} ${s.browser.version ?? ''}`;
  $('c-server').textContent = `${s.storage.url} (${s.storage.username})`;
  $('c-folder').textContent = s.storage.folder;
  $('remember').checked = s.remember;
  show($('c-locked'), !s.unlocked);
  show($('c-rejoin'), s.unlocked && s.state === 'setup');
  show($('sync-now'), s.unlocked && s.state !== 'setup');
  const line = !s.unlocked
    ? 'Locked: enter the sync passphrase to resume.'
    : s.state === 'syncing'
      ? 'Syncing…'
      : `Last synced ${ago(s.lastSync)}.`;
  $('state-line').textContent = line;
  if (s.state === 'error' && s.lastError) error(s.lastError);
}

function showPassStep(s) {
  show($('step-pass'), true);
  $('pass-title').textContent = exists ? '2. Join your synced bookmarks' : '2. Start a new sync';
  $('pass-intro').textContent = exists
    ? 'Enter the passphrase you chose when you set up markSCW on your first browser.'
    : "This browser's bookmarks become the starting copy. Choose a passphrase: you'll need it once on each browser that joins.";
  show($('pass2-wrap'), !exists);
  $('pass2').required = !exists;
  $('pass-note').textContent = exists
    ? ''
    : "The passphrase can't be recovered. If it's lost, each browser keeps its own bookmarks and you can start a new sync, but the synced copy can't be read.";
  $('go').textContent = exists ? 'Back up and join' : 'Back up and start syncing';
  const warn = [];
  if (s.browserSyncOn) {
    warn.push(
      `${s.browser.name}'s own sync is on. Either turn it off for bookmarks, or use markSCW on only one ${s.browser.name} install and let ${s.browser.name} sync carry bookmarks to the others. Two sync tools on one browser make duplicates.`,
    );
  }
  if (s.browser.family === 'firefox') {
    warn.push("If Firefox Sync is on for bookmarks, use markSCW on only one Firefox install (Firefox doesn't tell extensions whether its sync is on).");
  }
  warn.push('Turn Floccus off in this browser before joining.');
  $('sync-warning').textContent = warn.join(' ');
  show($('sync-warning'), true);
}

$('storage-form').onsubmit = async (e) => {
  e.preventDefault();
  error(null);
  let url;
  try {
    url = davUrl($('url').value, $('user').value.trim());
  } catch {
    return error({ message: "That server address isn't valid." });
  }
  // Ask for access to this server only (must happen straight from the click).
  const origin = `${new URL(url).origin}/*`;
  const granted = await api.permissions.request({ origins: [origin] });
  if (!granted) return error({ message: 'markSCW needs permission to reach that server.' });
  const storage = { url, username: $('user').value.trim(), password: $('password').value, folder: $('folder').value.trim() || 'markSCW' };
  busy('Checking the server…');
  try {
    exists = (await ask('probe', { storage })).exists;
    pending = storage;
  } catch (err) {
    error(err);
  } finally {
    busy(null);
  }
  await render();
};

$('back').onclick = async () => {
  pending = null;
  error(null);
  await render();
};

$('pass-form').onsubmit = async (e) => {
  e.preventDefault();
  error(null);
  const passphrase = $('pass1').value;
  if (!exists && passphrase !== $('pass2').value) return error({ message: "The two passphrases don't match." });
  const s = await ask('status');
  busy('Saving a backup of this browser\'s bookmarks…');
  try {
    await downloadBackup(s.browser.name);
    busy(exists ? 'Joining (this can take a moment)…' : 'Creating the sync…');
    const result = await ask('connect', { storage: pending, passphrase, create: !exists, remember: $('remember-new').checked });
    if (result.state === 'error') error(result.lastError);
    pending = null;
    $('pass1').value = '';
    $('pass2').value = '';
  } catch (err) {
    error(err);
  } finally {
    busy(null);
  }
  await render();
};

$('unlock').onclick = async () => {
  error(null);
  busy('Unlocking…');
  try {
    await ask('unlock', { passphrase: $('unlock-pass').value });
    $('unlock-pass').value = '';
  } catch (err) {
    error(err);
  } finally {
    busy(null);
  }
  await render();
};

$('rejoin').onclick = async () => {
  error(null);
  const s = await ask('status');
  busy('Saving a backup, then rejoining…');
  try {
    await downloadBackup(s.browser.name);
    await ask('rejoin');
  } catch (err) {
    error(err);
  } finally {
    busy(null);
  }
  await render();
};

$('sync-now').onclick = async () => {
  error(null);
  busy('Syncing…');
  try {
    const st = await ask('syncNow');
    if (st.state === 'error') error(st.lastError);
  } finally {
    busy(null);
  }
  await render();
};

$('remember').onchange = () => ask('setRemember', { remember: $('remember').checked });

$('disconnect').onclick = async () => {
  if (!confirm('Disconnect this browser from markSCW? Bookmarks are not changed.')) return;
  await ask('disconnect');
  pending = null;
  await render();
};

render().catch(error);
