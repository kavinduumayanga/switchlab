# SwitchLab

SwitchLab demonstrates rollouts, outages, faulty releases and rollback for the Microsoft Champs session **Zero Downtime: Engineering Blue-Green Deployments on Azure**. Stage 02 provides one Express application with three release presets. Stage 03 adds a terminal monitor that probes the same endpoint as the browser.

## Stage 02 · SwitchLab application

### Run locally

Use Node.js 22 LTS (22.3 or later for the tests) and npm. The frontend uses HTML5, CSS and vanilla JavaScript. Express 5 is the only runtime dependency.

```sh
npm ci
npm start
```

Open [localhost:8080](http://localhost:8080). The server listens on all IPv4 interfaces. Ctrl+C or SIGTERM stops accepting new connections and gives active requests up to 10 seconds to finish.

### Release presets

Run one preset at a time. The browser shows the release that answered the latest request.

| Command | APP_VERSION | APP_ENVIRONMENT | FAULT_MODE | GET /api/version |
| --- | --- | --- | --- | --- |
| `npm run start:blue` | 1.0.0 | blue | false | 200 |
| `npm run start:green` | 2.0.0 | green | false | 200 |
| `npm run start:faulty` | 3.0.0 | red | true | 500 |

The page requests release data immediately and every 500 ms. It skips ticks while a request is pending and times out after three seconds. Keep the tab visible during the session because browsers can throttle background timers.

The server timestamp comes from the release. The last successful request shows when the browser received a healthy response. Both use UTC. During an outage the last known release stays visible and the connection changes to Disconnected. A faulty release returns its own metadata and changes the display to red. Reloading clears the page's change history and last success time.

### Configuration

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

### HTTP API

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

## Stage 03 · Terminal availability monitor

Run the monitor from the repository root. It needs Bash 3.2 or later, curl with fractional timeouts, and standard macOS or Linux tools. It runs independently of Node.js and the frontend.

```sh
bash monitoring/monitor.sh
bash monitoring/monitor.sh --url http://localhost:8080/api/version --interval 0.5 --timeout 2
bash monitoring/monitor.sh --help
```

| Option | Default | Effect |
| --- | --- | --- |
| `--url` | `http://localhost:8080/api/version` | Probe this exact HTTP or HTTPS URL with GET. Include the path. |
| `--interval` | 0.5 | Seconds to wait after a probe finishes |
| `--timeout` | 2 | Maximum seconds for a request, including connection setup |
| `--no-color` | Off | Print plain text |
| `--help` | Off | Print usage and exit |

Both times accept 0.001 through 86400 seconds with up to three decimal places. Requests run sequentially. The time between starts includes request duration, the configured delay and a little processing time. The monitor asks caches to revalidate and discard responses. It never follows redirects.

### Local rehearsal

Start both terminals in the repository root. Run `npm ci` once before the rehearsal. If the application is already running, stop it with Ctrl+C before starting Blue.

1. In terminal 1, run `npm run start:blue`. Open [localhost:8080](http://localhost:8080) and keep the tab visible.
2. In terminal 2, run `bash monitoring/monitor.sh`. Confirm that Blue returns HTTP 200.
3. Stop Blue with Ctrl+C in terminal 1. Wait for a connection failure, then run `npm run start:green`. Look for recovery and the version change.
4. Stop Green and run `npm run start:faulty`. Expect HTTP 500 with red release headers even though `/health` still returns 200. Restore Green to demonstrate rollback.
5. Press Ctrl+C in terminal 2 to print the summary. Stop the application separately in terminal 1.

The gap between local server processes demonstrates downtime. Live traffic routing comes in a later stage.

### Azure Container Apps

Replace the example hostname with the application's public ingress FQDN. Use the shared endpoint to observe routing between revisions.

```sh
bash monitoring/monitor.sh --url https://switchlab.example.azurecontainerapps.io/api/version --interval 0.5 --timeout 3
```

The URL is visible in the header and shell history. Keep credentials and secrets out of it. Monitor `/api/version` for the demo. A successful `/health` probe only establishes infrastructure health.

### Reading the terminal

Cyan identifies Blue, green identifies Green and red identifies the faulty Red environment. HTTP successes are green and failures are red. Yellow marks version or environment changes. Grey marks timing and connection details. Output is plain when redirected, when `NO_COLOR` is set to a nonempty value, in a dumb terminal or with `--no-color`.

```text
TIME       HTTP       ENVIRONMENT    VERSION         LATENCY
07:37:37   200        blue           v1.0.0           7.7 ms
07:37:38  RELEASE CHANGE DETECTED: v1.0.0 -> v2.0.0
07:37:38  ENVIRONMENT CHANGE DETECTED: blue -> green
07:37:38   200        green          v2.0.0           2.1 ms
```

Each row uses the current response's `X-App-Version` and `X-App-Environment` headers. A dash means the header was unavailable. The monitor compares each field with its last known value, including on HTTP errors. The release count tracks version transitions only. Alternating responses can produce many transitions during a traffic split. A single new version does not establish rollout completion.

### Interpreting the summary

- **Request availability** equals 100 × completed HTTP 2xx successes divided by all finished probes, including network failures. Any curl error takes precedence over a partial HTTP response. Redirects and all other non-2xx responses count as HTTP errors. Timeouts have a separate counter. Connection errors include DNS, TLS and other curl failures. HTTP 000 means no HTTP status was received.
- **Latency** uses curl's total transfer time. Rows show individual attempts. Average, minimum and maximum include only successful transfers. Missing statistics display as `n/a`.
- **Failure periods** start at the first failed probe's completion, including when monitoring begins during a failure. The first subsequent success ends the episode. Ctrl+C or SIGTERM cancels an unfinished request and measures an ongoing episode through shutdown. The longest and total periods include that episode.
- **Sampling limits** apply throughout. Local wall-clock timestamps have one-second resolution, so short episodes can show ~0s and clock changes can skew estimates. The monitor can miss interruptions between probes. Timeouts delay detection, and a network problem on the presenter's machine can look like a service failure. A run with zero failed probes establishes only what this client observed.

## Tests

After installing dependencies, run both suites from the repository root.

```sh
npm test
```

Node’s built-in test runner starts isolated HTTP servers on temporary loopback ports. You can also run either suite separately.

- `node --test tests/server.test.js` checks configuration, frontend assets, headers, caching and both API endpoints for all three presets.
- `node --test tests/monitor.test.js` uses local HTTP fixtures to check release transitions, failures, recovery, timeouts, argument validation and shutdown. It requires Bash and curl and uses only built-in Node.js modules.
