# SwitchLab

Stage 02 of the Microsoft Champs session **Zero Downtime: Engineering Blue-Green Deployments on Azure**. One Express application serves all three releases. The open browser follows the backend that answers each request, so you can demonstrate a rollout, an outage, a faulty release and a rollback.

## Run locally

Use Node.js 22 LTS (22.3 or later for the tests) and npm. The frontend uses HTML5, CSS and vanilla JavaScript. Express 5 is the only runtime dependency.

```sh
npm ci
npm start
```

Open [localhost:8080](http://localhost:8080). The server listens on all IPv4 interfaces. Ctrl+C or SIGTERM stops accepting new connections and gives active requests up to 10 seconds to finish.

## Rehearse a release

Start one preset at a time. Leave the browser open, stop the current server with Ctrl+C and start the next preset on the same port. Return to Green or Blue to demonstrate recovery. The gap between local processes demonstrates downtime. Live traffic routing comes in a later stage.

| Command | APP_VERSION | APP_ENVIRONMENT | FAULT_MODE | GET /api/version |
| --- | --- | --- | --- | --- |
| `npm run start:blue` | 1.0.0 | blue | false | 200 |
| `npm run start:green` | 2.0.0 | green | false | 200 |
| `npm run start:faulty` | 3.0.0 | red | true | 500 |

The page requests release data immediately and every 500 ms. It skips ticks while a request is pending and times out after three seconds. Keep the tab visible during the session because browsers can throttle background timers.

The server timestamp comes from the release. The last successful request shows when the browser received a healthy response. Both use UTC. During an outage the last known release stays visible and the connection changes to Disconnected. A faulty release returns its own metadata and changes the display to red. Reloading clears the page's change history and last success time.

## Configuration

`npm start` reads the process environment and uses the defaults below. Each preset uses Node's `--env-file` option with a file in `releases/`. Exported variables take precedence, so clear conflicting values before using presets. For a custom release, copy `.env.example` to `.env`, edit it and run `node --env-file=.env src/server.js`.

| Variable | Default | Accepted values |
| --- | --- | --- |
| PORT | 8080 | Decimal integer 1–65535 without leading zeros |
| APP_VERSION | 1.0.0 | Three dot-separated numeric components of 1–6 digits each. Versions 2.0.0 and 3.0.0 select green and red. Other versions use blue. |
| APP_ENVIRONMENT | blue | 1–32 letters, digits, underscores or hyphens, starting with a letter or digit |
| GIT_COMMIT | local | Commit identifier, up to 128 characters |
| BUILD_NUMBER | local | Build identifier, up to 128 characters |
| FAULT_MODE | false | Exactly `true` or `false`. Controls the version endpoint independently of the theme. |

Identifiers start with an ASCII letter or digit and can also contain periods, underscores and hyphens. Invalid settings stop startup and identify the offending variable. Supply commit and build values explicitly to display them.

## HTTP API

Every application response carries `X-App-Version` and `X-App-Environment`, including errors. Responses use `Cache-Control: no-store`.

| Request | Result |
| --- | --- |
| `GET /` | 200 HTML release display |
| `GET /health` | 200 JSON with name, version, environment, serverTimestamp, uptimeSeconds and healthy status, even in fault mode |
| `GET /api/version` | 200 JSON for a healthy release. Fault mode returns 500 with the same fields and status `degraded`. |

```sh
curl -i http://localhost:8080/
curl -i http://localhost:8080/health
curl -i http://localhost:8080/api/version
```

Example faulty version response body

```json
{
  "name": "SwitchLab",
  "version": "3.0.0",
  "environment": "red",
  "serverTimestamp": "2026-12-18T02:00:19.621Z",
  "uptimeSeconds": 12,
  "gitCommit": "local",
  "buildNumber": "local",
  "status": "degraded"
}
```

## Tests

Run `npm test` after installation. Node's built-in test runner starts isolated HTTP servers on temporary loopback ports. It checks configuration, frontend assets, headers, caching and both API endpoints for all three presets.
