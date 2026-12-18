const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const fields = {
  APP_VERSION: /^\d{1,6}\.\d{1,6}\.\d{1,6}$/,
  APP_ENVIRONMENT: /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/,
  GIT_COMMIT: identifier,
  BUILD_NUMBER: identifier,
  FAULT_MODE: /^(true|false)$/,
};
const defaults = {
  APP_VERSION: '1.0.0', APP_ENVIRONMENT: 'blue', GIT_COMMIT: 'local',
  BUILD_NUMBER: 'local', FAULT_MODE: 'false',
};

function validate(name, value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`Invalid ${name}`);
  return value;
}

function validateMetadata(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).some(key => !Object.hasOwn(fields, key))) {
    throw new Error('Invalid release metadata');
  }
  for (const [key, pattern] of Object.entries(fields)) validate(key, data[key], pattern);
  validate('GIT_COMMIT', data.GIT_COMMIT, /^([a-f0-9]{40}|[a-f0-9]{64})$/);
  return data;
}

function loadRelease() {
  try {
    return validateMetadata(JSON.parse(readFileSync(join(__dirname, '../release.json'), 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return defaults;
    throw error;
  }
}

function readConfig(env = process.env, release = loadRelease()) {
  const port = Number(validate('PORT', env.PORT ?? '8080', /^[1-9]\d{0,4}$/));
  if (port > 65535) throw new Error('Invalid PORT');
  const setting = key => validate(key, env[key] ?? release[key], fields[key]);
  return {
    port,
    platform: env.WEBSITE_SITE_NAME || env.WEBSITE_INSTANCE_ID ? 'Azure App Service' : 'Local',
    version: setting('APP_VERSION'),
    environment: setting('APP_ENVIRONMENT'),
    gitCommit: setting('GIT_COMMIT'),
    buildNumber: setting('BUILD_NUMBER'),
    faultMode: setting('FAULT_MODE') === 'true',
  };
}

module.exports = { readConfig, validateMetadata };
