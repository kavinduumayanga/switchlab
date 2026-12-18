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
    port: 8080, version: '1.0.0', environment: 'blue',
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
    for (const path of ['/', '/health', '/api/version', '/missing']) {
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

  test(`${release} version returns HTTP ${code} and uncached metadata`, async t => {
    const get = await serve(t, { ...preset, GIT_COMMIT: 'acf001', BUILD_NUMBER: '51' });
    const response = await get('/api/version');
    assert.equal(response.status, code);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.deepEqual(data, {
      name: 'SwitchLab', version, environment, gitCommit: 'acf001', buildNumber: '51',
      status: code === 200 ? 'healthy' : 'degraded',
      serverTimestamp: new Date(data.serverTimestamp).toISOString(),
      uptimeSeconds: data.uptimeSeconds,
    });
    assert.ok(Number.isInteger(data.uptimeSeconds) && data.uptimeSeconds >= 0);
  });
}
