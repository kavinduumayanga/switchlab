const body = document.body;
let release;
let polling = false;

function show(id, value) {
  const element = document.getElementById(id);
  if (element.textContent !== value) element.textContent = value;
}

function duration(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function sameRelease(data) {
  return release && data.version === release.version && data.environment === release.environment &&
    data.gitCommit === release.gitCommit && data.buildNumber === release.buildNumber;
}

function displayRelease(data) {
  const lastVersion = release?.version;
  if (!sameRelease(data)) {
    release = data;
    pending?.abort();
    pending = null;
    reportState('idle', 'Not tested');
  }
  if (lastVersion !== data.version) {
    body.dataset.theme = ({ '2.0.0': 'green', '3.0.0': 'red' })[data.version] || 'blue';
    show('change', lastVersion ? `Changed from v${lastVersion} to v${data.version}` : 'No version changes detected');
    if (lastVersion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.querySelector('.hero').animate([{ opacity: .55 }, { opacity: 1 }], 420);
    }
  }
  show('version', 'v' + data.version);
  show('environment', data.environment);
  show('platform', data.platform || '—');
  show('commit', data.gitCommit);
  show('build', data.buildNumber);
  show('uptime', duration(data.uptimeSeconds));
  show('timestamp', data.serverTimestamp.slice(11, 23) + ' UTC');
}

async function poll() {
  if (polling) return;
  polling = true;
  let response;
  try {
    response = await fetch('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    const data = await response.json();
    if (data?.name !== 'SwitchLab' || !Number.isInteger(data.uptimeSeconds) ||
        ![data.version, data.environment, data.gitCommit, data.buildNumber, data.serverTimestamp]
          .every(value => typeof value === 'string' && value.length)) {
      throw new Error('Invalid release data');
    }
    displayRelease(data);
    if (!response.ok || data.status !== 'healthy') throw new Error('Unhealthy release');
    body.dataset.state = 'ok';
    show('connection', 'Connected');
    show('http', '200 OK');
    show('success', new Date().toISOString().slice(11, 23) + ' UTC');
  } catch {
    body.dataset.state = 'error';
    show('connection', response ? 'Degraded' : 'Disconnected');
    show('http', response ? (response.ok ? 'Invalid response' : response.status + ' Error') : 'Offline');
  } finally {
    polling = false;
  }
}

let checkingHealth = false;
async function checkHealth() {
  if (checkingHealth) return;
  checkingHealth = true;
  let response;
  let healthy = false;
  try {
    response = await fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    healthy = response.ok && (await response.json()).status === 'healthy';
  } catch {
    // A failed probe only affects the infrastructure indicator.
  } finally {
    document.getElementById('health').dataset.ok = healthy;
    show('health', healthy ? 'Healthy' : response ? 'Unhealthy' : 'Offline');
    checkingHealth = false;
  }
}

const generate = document.getElementById('generate');
let pending;
let report;

function reportState(state, status, reason = '') {
  document.getElementById('report').dataset.state = state;
  document.getElementById('result').hidden = state !== 'success';
  document.getElementById('report-error').hidden = state !== 'error';
  generate.disabled = state === 'loading';
  show('generate', state === 'error' ? 'Retry' : 'Generate System Report');
  show('report-status', status);
  show('reason', reason);
  show('feedback', '');
  if (state !== 'success') report = null;
}

generate.addEventListener('click', async () => {
  if (pending) return;
  const request = new AbortController();
  pending = request;
  reportState('loading', 'Generating…');
  const timer = setTimeout(() => request.abort(), 5000);
  let response;
  try {
    response = await fetch('/api/report', { cache: 'no-store', signal: request.signal });
    const data = await response.json().catch(() => null);
    if (pending !== request) return;
    if (data?.version && (data.version !== release.version || data.environment !== release.environment ||
        (response.ok && !sameRelease(data)))) {
      reportState('idle', 'Different release · Not tested');
      return;
    }
    if (!response.ok) {
      reportState('error', 'Failed · HTTP ' + response.status,
        response.status === 500 ? 'The application is online, but report functionality is unavailable.'
          : 'The server could not complete the request.');
      return;
    }
    if (data?.status !== 'success' || !data.reportId) throw new Error('Invalid report');
    report = data;
    show('report-id', data.reportId);
    show('generated', data.generatedAt);
    show('report-version', 'v' + data.version);
    show('report-env', data.environment);
    show('report-uptime', duration(data.serverUptimeSeconds));
    show('report-commit', data.gitCommit);
    show('report-build', data.buildNumber);
    reportState('success', 'Success · HTTP 200');
  } catch {
    if (pending !== request) return;
    if (response) {
      reportState('error', 'Invalid response', 'The server returned an incomplete report.');
    } else {
      reportState('error', request.signal.aborted ? 'Timed out' : 'Connection failed',
        'No response received. Check the connection and try again.');
    }
  } finally {
    clearTimeout(timer);
    if (pending === request) pending = null;
  }
});

document.getElementById('copy').addEventListener('click', async () => {
  const current = report;
  try {
    await navigator.clipboard.writeText(JSON.stringify(current, null, 2));
    if (current === report) show('feedback', 'Copied');
  } catch {
    if (current === report) show('feedback', 'Clipboard unavailable. Download the JSON instead.');
  }
});

document.getElementById('download').addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  link.download = `switchlab-${report.reportId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

poll();
checkHealth();
setInterval(poll, 500);
setInterval(checkHealth, 500);
