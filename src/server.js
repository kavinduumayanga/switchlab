const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readConfig } = require('./config');

function createApp(config = readConfig()) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');

  app.use((req, res, next) => {
    res.set({
      'X-App-Version': config.version,
      'X-App-Environment': config.environment,
      'Cache-Control': 'no-store',
    });
    next();
  });

  const snapshot = () => ({
    name: 'SwitchLab',
    version: config.version,
    environment: config.environment,
    serverTimestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
  });

  app.get('/health', (req, res) => {
    res.json({ ...snapshot(), status: 'healthy' });
  });

  app.get('/api/version', (req, res) => {
    res.json({
      ...snapshot(),
      platform: config.platform,
      gitCommit: config.gitCommit,
      buildNumber: config.buildNumber,
      status: 'healthy',
    });
  });

  app.get('/api/report', (req, res) => {
    const { version, environment, gitCommit, buildNumber } = config;
    if (config.faultMode) {
      return res.status(500).json({
        status: 'error',
        code: 'REPORT_GENERATION_FAILED',
        message: 'Report generation is unavailable for this release.',
        version,
        environment,
      });
    }
    const { name, serverTimestamp, uptimeSeconds } = snapshot();
    res.json({
      reportId: randomUUID(),
      applicationName: name,
      version,
      environment,
      generatedAt: serverTimestamp,
      serverUptimeSeconds: uptimeSeconds,
      gitCommit,
      buildNumber,
      status: 'success',
    });
  });

  app.use(express.static(path.join(__dirname, '../public'), { cacheControl: false }));
  return app;
}

if (require.main === module) {
  const config = readConfig();
  const server = createApp(config).listen(config.port, '0.0.0.0', () => {
    console.log(`SwitchLab v${config.version} (${config.environment}) on http://localhost:${config.port}`);
  });

  function shutdown() {
    console.log('Stopping SwitchLab');
    server.close();
    setTimeout(() => server.closeAllConnections(), 10000).unref();
  }

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

module.exports = { createApp };
