const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
const { readConfig } = require('../src/config');
const { createApp } = require('../src/server');

async function serve(t, env = {}) {
  const server = createApp(readConfig(env)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return path => fetch(`http://127.0.0.1:${server.address().port}${path}`);
}

test('default configuration', () => {
  assert.deepEqual(readConfig({}), {
    port: 8080, platform: 'Local', version: '1.0.0', environment: 'blue',
    gitCommit: 'local', buildNumber: 'local', faultMode: false,
  });
  assert.equal(readConfig({ PORT: '4000' }).port, 4000);
});

test('invalid settings fail at startup', () => {
  for (const [name, values] of Object.entries({
    PORT: ['0', '65536', '1.5', 'abc'],
    APP_VERSION: ['v1', '1.2'],
    APP_ENVIRONMENT: ['', 'blue\r\nX: injected'],
    GIT_COMMIT: ['a b'], BUILD_NUMBER: ['#3'], FAULT_MODE: ['yes', '0'],
  })) {
    for (const value of values) {
      assert.throws(() => readConfig({ [name]: value }), new RegExp(name));
    }
  }
});

test('frontend and assets are served', async t => {
  const get = await serve(t);
  for (const [path, content] of [['/', 'SwitchLab'], ['/app.js', '/api/version'], ['/style.css', 'body']]) {
    const response = await get(path);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(content));
  }
});

for (const [release, version, environment, code] of [
  ['blue', '1.0.0', 'blue', 200],
  ['green', '2.0.0', 'green', 200],
  ['faulty', '3.0.0', 'red', 500],
]) {
  const preset = parseEnv(readFileSync(`releases/${release}.env`, 'utf8'));
  test(`${release} returns release headers on success and errors`, async t => {
    const get = await serve(t, preset);
    for (const path of ['/', '/health', '/api/version', '/api/report', '/missing']) {
      const response = await get(path);
      assert.equal(response.headers.get('x-app-version'), version);
      assert.equal(response.headers.get('x-app-environment'), environment);
      await response.text();
    }
  });

  test(`${release} infrastructure remains healthy and uncached`, async t => {
    const get = await serve(t, preset);
    const response = await get('/health');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).status, 'healthy');
  });

  test(`${release} version returns HTTP 200 and uncached metadata`, async t => {
    const get = await serve(t, { ...preset, GIT_COMMIT: 'acf001', BUILD_NUMBER: '51' });
    const response = await get('/api/version');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.deepEqual(data, {
      name: 'SwitchLab', platform: 'Local', version, environment, gitCommit: 'acf001', buildNumber: '51',
      status: 'healthy',
      serverTimestamp: new Date(data.serverTimestamp).toISOString(),
      uptimeSeconds: data.uptimeSeconds,
    });
    assert.ok(Number.isInteger(data.uptimeSeconds) && data.uptimeSeconds >= 0);
  });

  test(`${release} report returns HTTP ${code} with uncached release metadata`, async t => {
    const get = await serve(t, { ...preset, GIT_COMMIT: 'abc123', BUILD_NUMBER: 'local-42' });
    const start = Date.now();
    const response = await get('/api/report');
    assert.equal(response.status, code);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-type'), /application\/json/);
    const data = await response.json();
    if (code === 500) {
      assert.deepEqual(data, {
        status: 'error', code: 'REPORT_GENERATION_FAILED',
        message: 'Report generation is unavailable for this release.', version, environment,
      });
      for (const path of ['/', '/health', '/api/version']) {
        const available = await get(path);
        assert.equal(available.status, 200);
        await available.text();
      }
      return;
    }
    assert.match(data.reportId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.ok(Date.parse(data.generatedAt) >= start && Date.parse(data.generatedAt) <= Date.now());
    assert.ok(Number.isInteger(data.serverUptimeSeconds) && data.serverUptimeSeconds >= 0);
    assert.deepEqual(data, {
      reportId: data.reportId, applicationName: 'SwitchLab', version, environment,
      generatedAt: new Date(data.generatedAt).toISOString(), serverUptimeSeconds: data.serverUptimeSeconds,
      gitCommit: 'abc123', buildNumber: 'local-42', status: 'success',
    });
    const next = await (await get('/api/report')).json();
    assert.equal(next.status, 'success');
    assert.notEqual(next.reportId, data.reportId);
  });
}

test('fault mode controls reports independently of release colour', async t => {
  const get = await serve(t, { FAULT_MODE: 'true' });
  assert.equal((await get('/api/report')).status, 500);
  assert.equal((await get('/api/version')).status, 200);
});

const packaged = {
  APP_VERSION: '2.0.0', APP_ENVIRONMENT: 'green', FAULT_MODE: 'false',
  GIT_COMMIT: 'a'.repeat(40), BUILD_NUMBER: '123',
};

test('release metadata requires exactly five valid string fields', () => {
  const { validateMetadata } = require('../src/config');
  assert.deepEqual(validateMetadata(packaged), packaged);
  for (const key of Object.keys(packaged)) {
    const partial = { ...packaged };
    delete partial[key];
    assert.throws(() => validateMetadata(partial), new RegExp(key));
    assert.throws(() => validateMetadata({ ...packaged, [key]: false }));
  }
  for (const invalid of [null, [], { ...packaged, secret: 'hidden' },
    { ...packaged, GIT_COMMIT: 'local' }, { ...packaged, FAULT_MODE: '1' }]) {
    assert.throws(() => validateMetadata(invalid));
  }
});

test('App Service supplies the port and platform independently of release identity', () => {
  const local = readConfig({}, packaged);
  assert.equal(local.platform, 'Local');
  for (const slot of ['production', 'staging']) {
    assert.deepEqual(readConfig({
      PORT: '9456', WEBSITE_SITE_NAME: 'demo', WEBSITE_SLOT_NAME: slot,
    }, packaged), { ...local, port: 9456, platform: 'Azure App Service' });
  }
});

test('runtime overrides win field by field', () => {
  assert.deepEqual(readConfig({ APP_VERSION: '4.0.0', APP_ENVIRONMENT: 'test',
    GIT_COMMIT: 'abc', BUILD_NUMBER: '42', FAULT_MODE: 'true' }, packaged), {
    port: 8080, platform: 'Local', version: '4.0.0', environment: 'test',
    gitCommit: 'abc', buildNumber: '42', faultMode: true,
  });
  assert.equal(readConfig({ FAULT_MODE: 'true' }, packaged).environment, 'green');
});
