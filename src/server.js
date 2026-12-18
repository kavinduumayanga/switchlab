const express = require('express');
const path = require('node:path');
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
    res.status(config.faultMode ? 500 : 200).json({
      ...snapshot(),
      gitCommit: config.gitCommit,
      buildNumber: config.buildNumber,
      status: config.faultMode ? 'degraded' : 'healthy',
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
