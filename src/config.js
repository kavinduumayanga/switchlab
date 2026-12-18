function readConfig(env = process.env) {
  function setting(name, fallback, pattern) {
    const value = env[name] ?? fallback;
    if (!pattern.test(value)) throw new Error(`Invalid ${name}`);
    return value;
  }

  const port = Number(setting('PORT', '8080', /^[1-9]\d{0,4}$/));
  if (port > 65535) throw new Error('Invalid PORT');
  const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

  return {
    port,
    version: setting('APP_VERSION', '1.0.0', /^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
    environment: setting('APP_ENVIRONMENT', 'blue', /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/),
    gitCommit: setting('GIT_COMMIT', 'local', identifier),
    buildNumber: setting('BUILD_NUMBER', 'local', identifier),
    faultMode: setting('FAULT_MODE', 'false', /^(true|false)$/) === 'true',
  };
}

module.exports = { readConfig };
