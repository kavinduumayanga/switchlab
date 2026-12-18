const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { mkdtempSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const script = join(__dirname, '../monitoring/monitor.sh');

async function listen(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function monitor(t, handler, timeout = '1', useDefault = false) {
  const server = createServer(handler);
  const port = await listen(server);

  const dir = mkdtempSync(join(tmpdir(), 'monitor test-'));
  // Route the unmodified default URL to a test proxy on an ephemeral port.
  const target = useDefault ? [] : ['--url', `http://127.0.0.1:${port}/api/version`];
  const proxy = useDefault ? { http_proxy: `http://127.0.0.1:${port}`, no_proxy: '', NO_PROXY: '' } : {};
  const child = spawn('bash', [script, '--no-color', '--interval', '0.08',
    '--timeout', timeout, ...target],
    { env: { ...process.env, TMPDIR: dir, NO_PROXY: '*', no_proxy: '*', ...proxy } });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const done = once(child, 'close');
  t.after(async () => {
    child.kill('SIGKILL');
    await done;
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    server, port,
    async until(pattern) {
      const deadline = Date.now() + 5000;
      while (!pattern.test(output)) {
        if (Date.now() >= deadline || child.exitCode !== null) assert.fail(`Missing ${pattern}\n${output}`);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    },
    async stop(signal = 'SIGINT') {
      child.kill(signal);
      assert.deepEqual(await done, [0, null], output);
      assert.deepEqual(readdirSync(dir), []);
      assert.doesNotMatch(output, /\x1b/);
      assert.match(output, /Probe summary/);
      return output;
    },
  };
}

function reply(res, code, version, environment) {
  if (version) res.setHeader('x-App-verSION', version);
  if (environment) res.setHeader('X-APP-ENVIRONMENT', environment);
  res.writeHead(code);
  res.end('intentionally no release metadata in body');
}

test('sequential routing, missing headers, HTTP failures and rollback', async t => {
  const responses = [
    [200, '1.0.0', 'blue'], [204], [200, '2.0.0', 'green'],
    [200, '1.0.0', 'blue'], [500, '3.0.0', 'red'], [302],
    [200, '2.0.0', 'green'], [200, '2.0.0', 'canary'],
  ];
  const m = await monitor(t, (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/api/version');
    assert.match(req.headers['cache-control'], /no-cache/);
    if (responses.length) reply(res, ...responses.shift());
  });
  await m.until(/200 +canary +v2.0.0.*ms/);
  const out = await m.stop();
  assert.match(out, /204 +- +- +[0-9.]+ ms/);
  assert.match(out, /500 +red +v3.0.0/);
  assert.match(out, /ENVIRONMENT CHANGE DETECTED: green -> canary/);
  assert.match(out, /RELEASE CHANGE DETECTED: v1.0.0 -> v2.0.0/);
  assert.match(out, /RELEASE CHANGE DETECTED: v2.0.0 -> v1.0.0/);
  assert.match(out, /Release changes +4/);
  assert.match(out, /Initial \/ final release +v1.0.0 \/ v2.0.0/);
  assert.match(out, /Request availability +75.000%/);
  assert.match(out, /HTTP errors +0 \/ 0 \/ 2/);
  assert.match(out, /Observed failure episodes +1/);
  assert.match(out, /SERVICE RECOVERED/);
});

test('connection refused, server restart and SIGTERM', async t => {
  const m = await monitor(t, (req, res) => reply(res, 200, '1.0.0', 'blue'));
  await m.until(/200 +blue/);
  await new Promise(resolve => m.server.close(resolve));
  await m.until(/CONNECT .*curl 7/);
  await listen(m.server, m.port);
  await m.until(/SERVICE RECOVERED/);
  const out = await m.stop('SIGTERM');
  assert.match(out, /OUTAGE DETECTED/);
  assert.match(out, /HTTP errors +0 \/ [1-9]\d* \/ 0/);
  assert.match(out, /Release changes +0/);
});

test('timeout remains ongoing without successful latency samples', async t => {
  const m = await monitor(t, () => {}, '0.1');
  await m.until(/TIMEOUT .*curl 28/);
  const out = await m.stop();
  assert.match(out, /HTTP errors +[1-9]\d* \/ 0 \/ 0/);
  assert.match(out, /episodes +1 +\(ongoing/);
  assert.match(out, /Successful latency .*n\/a/);
  assert.doesNotMatch(out, /ZERO FAILED/);
});

test('SIGINT cancels an in-flight probe and keeps completed successes', async t => {
  let calls = 0;
  const m = await monitor(t, (req, res) => {
    if (++calls === 1) reply(res, 200, '2.0.0', 'green');
  }, '10');
  await m.until(/200 +green/);
  if (calls === 1) await once(m.server, 'request');
  const out = await m.stop();
  assert.match(out, /Total requests +1\n/);
  assert.match(out, /100.000%/);
  assert.match(out, /ZERO FAILED PROBES OBSERVED/);
});

test('stopping before the first response leaves availability undefined', async t => {
  const m = await monitor(t, () => {}, '10');
  await once(m.server, 'request');
  const out = await m.stop('SIGTERM');
  assert.match(out, /Total requests +0\n/);
  assert.match(out, /Request availability +n\/a/);
  assert.doesNotMatch(out, /ZERO FAILED/);
});

test('invalid or missing arguments and help', () => {
  for (const args of [['--url'], ['--url', 'file:///tmp'], ['--url', 'http://host:65536'],
    ['--interval', '0'], ['--timeout', '-2'], ['--timeout', 'NaN'], ['--unknown']]) {
    assert.equal(spawnSync('bash', [script, ...args], { timeout: 2000 }).status, 2);
  }
  assert.match(spawnSync('bash', [script, '--help']).stdout.toString(), /Usage:/);
});

test('default report probe detects functional failure and recovery', async t => {
  const url = 'http://localhost:8080/api/report';
  assert.ok(spawnSync('bash', [script, '--help']).stdout.toString().includes(url));
  let count = 0;
  const m = await monitor(t, (req, res) => {
    assert.equal(req.url, url);
    if (++count === 2) reply(res, 500, '3.0.0', 'red');
    else reply(res, 200, '2.0.0', 'green');
  }, '1', true);
  await m.until(/SERVICE RECOVERED/);
  const output = await m.stop();
  assert.match(output, /OUTAGE DETECTED/);
  assert.match(output, /500 +red +v3\.0\.0/);
  assert.match(output, /Failed requests +1\n/);
  assert.match(output, /Release changes +2/);
});
