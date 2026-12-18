const body = document.body;
let lastVersion;
let polling = false;

function show(id, value) {
  const element = document.getElementById(id);
  if (element.textContent !== value) element.textContent = value;
}

function duration(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function displayRelease(data) {
  if (lastVersion !== data.version) {
    body.dataset.theme = ({ '2.0.0': 'green', '3.0.0': 'red' })[data.version] || 'blue';
    show('change', lastVersion ? `Changed from v${lastVersion} to v${data.version}` : 'No version changes detected');
    if (lastVersion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.querySelector('.hero').animate([{ opacity: .55 }, { opacity: 1 }], 420);
    }
    lastVersion = data.version;
  }
  show('version', 'v' + data.version);
  show('environment', data.environment);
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
    show('health', 'Healthy');
    show('connection', 'Connected');
    show('http', '200 OK');
    show('success', new Date().toISOString().slice(11, 23) + ' UTC');
  } catch {
    body.dataset.state = 'error';
    show('health', 'Degraded');
    show('connection', response ? 'Degraded' : 'Disconnected');
    show('http', response ? (response.ok ? 'Invalid response' : response.status + ' Error') : 'Offline');
  } finally {
    polling = false;
  }
}

poll();
setInterval(poll, 500);
