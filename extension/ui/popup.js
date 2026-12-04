import { api, $, ask, ago, explain, show } from './ui.js';

async function render() {
  const s = await ask('status');
  show($('err'), false);
  if (!s.configured) {
    $('line').textContent = 'Not set up yet.';
    show($('sync'), false);
    show($('unlock'), false);
    return;
  }
  const locked = !s.unlocked;
  show($('unlock'), locked);
  show($('sync'), !locked && s.joined);
  if (locked) $('line').textContent = 'Locked. Enter your sync passphrase to start syncing.';
  else if (!s.joined || s.state === 'setup') $('line').textContent = 'This browser needs to (re)join. Open Settings.';
  else if (s.state === 'syncing') $('line').textContent = 'Syncing…';
  else $('line').textContent = `Last synced ${ago(s.lastSync)}.`;
  if (s.state === 'error' && s.lastError) {
    $('err').textContent = explain(s.lastError);
    show($('err'), true);
  }
}

$('sync').onclick = async () => {
  $('sync').disabled = true;
  $('line').textContent = 'Syncing…';
  try {
    await ask('syncNow');
  } finally {
    $('sync').disabled = false;
    await render();
  }
};

$('settings').onclick = () => api.runtime.openOptionsPage();

$('unlock').onsubmit = async (e) => {
  e.preventDefault();
  $('line').textContent = 'Unlocking…';
  try {
    await ask('unlock', { passphrase: $('pass').value });
    $('pass').value = '';
    await render();
  } catch (err) {
    await render();
    $('err').textContent = explain(err);
    show($('err'), true);
  }
};

render().catch((err) => {
  $('line').textContent = explain(err);
});
