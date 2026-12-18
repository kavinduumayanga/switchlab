// Run explicitly after packaging. Each installation needs npm registry or cache access.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

for (const [major, environment, status] of [[1, 'blue', 200], [2, 'green', 200], [3, 'red', 500]]) {
  const version = `${major}.0.0`;
  test(`npm start from SwitchLab ${version} ZIP`, async t => {
    const zip = join(__dirname, '../dist', `switchlab-${version}.zip`);
    const files = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' });
    assert.deepEqual(files.trim().split('\n').sort(), [
      'package-lock.json', 'package.json', 'public/app.js', 'public/index.html',
      'public/style.css', 'release.json', 'src/config.js', 'src/server.js',
    ]);
    const cwd = mkdtempSync(join(tmpdir(), 'switchlab-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    execFileSync('unzip', ['-q', zip], { cwd });
    execFileSync('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd });
    const metadata = require(join(cwd, 'release.json'));
    const port = 18690 + major;
    const env = { ...process.env, PORT: String(port), WEBSITE_SITE_NAME: 'demo',
      WEBSITE_SLOT_NAME: major === 1 ? 'staging' : 'production' };
    for (const key of Object.keys(metadata)) delete env[key];
    delete env.NODE_PATH;
    const server = spawn('npm', ['start'], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      let log = '';
      server.stdout.on('data', chunk => { log += chunk; });
      for (let i = 0; i < 100 && !log.includes(`localhost:${port}`); i++) {
        assert.equal(server.exitCode, null, log);
        await delay(100);
      }
      assert.ok(log.includes(`localhost:${port}`), log);
      for (const path of ['/', '/health', '/api/version', '/api/report']) {
        const response = await fetch(`http://127.0.0.1:${port}${path}`);
        assert.equal(response.status, path === '/api/report' ? status : 200);
        assert.equal(response.headers.get('x-app-version'), version);
        assert.equal(response.headers.get('x-app-environment'), environment);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        if (path === '/') {
          assert.match(await response.text(), /SwitchLab/);
          continue;
        }
        const data = await response.json();
        assert.equal(data.environment, environment);
        assert.equal(data.version, version);
        if (path === '/api/version') {
          assert.equal(data.platform, 'Azure App Service');
          assert.equal(data.gitCommit, metadata.GIT_COMMIT);
          assert.equal(data.buildNumber, metadata.BUILD_NUMBER);
        }
        if (path === '/api/report') {
          if (status === 500) assert.equal(data.code, 'REPORT_GENERATION_FAILED');
          else assert.ok(data.reportId);
        }
      }
    } finally {
      if (server.exitCode === null && server.signalCode === null) {
        const closed = once(server, 'close');
        process.kill(-server.pid, 'SIGTERM');
        await closed;
      }
    }
  });
}
