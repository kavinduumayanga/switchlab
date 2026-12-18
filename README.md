# SwitchLab

SwitchLab demonstrates rollouts, outages, faulty releases and rollback for the Microsoft Champs session **Zero Downtime: Engineering Blue-Green Deployments on Azure**.

## Deployment architecture

```text
GitHub repository → GitHub Actions → Azure App Service (Linux, Node.js 22)
                                     ├── production (public traffic)
                                     └── staging (candidate validation)
                                           ↕ swap with production
```

The planned workflow builds a source ZIP and deploys it directly to App Service. Azure installs the dependencies. No image build or registry is needed. This stage covers the application and local verification. Azure resources, GitHub Actions and live swaps are future work.

## SwitchLab application

### Run locally

Use Node.js 22 LTS (22.3 or later for the tests) and npm. The frontend uses HTML5, CSS and vanilla JavaScript. Express 5 is the only runtime dependency.

```sh
npm ci
npm start
```

Open [localhost:8080](http://localhost:8080). The server listens on all IPv4 interfaces. Ctrl+C or SIGTERM stops accepting new connections and gives active requests up to 10 seconds to finish.

### Release presets

Run one preset at a time. The browser shows the release that answered the latest request.

| Command | APP_VERSION | APP_ENVIRONMENT | FAULT_MODE | GET /api/version | GET /api/report |
| --- | --- | --- | --- | --- | --- |
| `npm run start:blue` | 1.0.0 | blue | false | 200 | 200 |
| `npm run start:green` | 2.0.0 | green | false | 200 | 200 |
| `npm run start:faulty` | 3.0.0 | red | true | 200 | 500 |

The page checks /health and /api/version independently at startup and every 500 ms. It skips ticks while a request is pending and times out after three seconds. Keep the tab visible during the session because browsers can throttle background timers.

The server timestamp comes from the release. The last successful request shows when the browser received a successful version response. Both use UTC. During an outage the last known release stays visible and the connection changes to Disconnected. A faulty release returns its own metadata and changes the display to red. Reloading clears the page's change history and last success time.

### Configuration

`npm start` reads the process environment and uses the defaults below in a source checkout. Each preset uses Node's `--env-file` option with a file in `releases/`. Exported variables take precedence, so clear conflicting values before using presets. For a custom release, copy `.env.example` to `.env`, edit it and run `node --env-file=.env src/server.js`.

| Variable | Default | Accepted values |
| --- | --- | --- |
| PORT | 8080 | Decimal integer 1–65535 without leading zeros |
| APP_VERSION | 1.0.0 | Three dot-separated numeric components of 1–6 digits each. Versions 2.0.0 and 3.0.0 select green and red. Other versions use blue. |
| APP_ENVIRONMENT | blue | 1–32 letters, digits, underscores or hyphens, starting with a letter or digit |
| GIT_COMMIT | local | Commit identifier, up to 128 characters |
| BUILD_NUMBER | local | Build identifier, up to 128 characters |
| FAULT_MODE | false | Exactly `true` or `false`. Forces report generation to fail when true, independently of the theme. |

Identifiers start with an ASCII letter or digit and can also contain periods, underscores and hyphens. Invalid settings stop startup and identify the offending variable. Only use public identifiers. The version API and successful reports display both values.

## Package a release

From a Git checkout with Bash, Node.js 22 and Info-ZIP installed, run any of these commands. Packaging works without installing dependencies first.

```sh
bash scripts/package-release.sh blue
bash scripts/package-release.sh green
bash scripts/package-release.sh faulty
```

| Preset | ZIP | Release | Fault mode |
| --- | --- | --- | --- |
| blue | `dist/switchlab-1.0.0.zip` | Blue 1.0.0 | false |
| green | `dist/switchlab-2.0.0.zip` | Green 2.0.0 | false |
| faulty | `dist/switchlab-3.0.0.zip` | Red 3.0.0 | true |

Each run stages fresh copies under `dist/` and replaces only the selected ZIP after successful assembly. Inspect with `unzip -l dist/switchlab-2.0.0.zip`. The ZIP root contains exactly these files.

```text
package.json
package-lock.json
release.json
src/config.js
src/server.js
public/index.html
public/app.js
public/style.css
```

The script reads the selected preset and writes its three settings plus the full Git HEAD (`GIT_COMMIT`) and `BUILD_NUMBER` as strings in `release.json`. The build uses `GITHUB_RUN_NUMBER` when available or Unix time in milliseconds locally. ZIPs include working tree edits. Use a clean checkout for builds that must correspond exactly to a commit.

The server validates the complete file before applying per-field process overrides. Missing files allow source and local Docker defaults. Malformed files fail startup. Never set `APP_VERSION`, `APP_ENVIRONMENT`, `GIT_COMMIT`, `BUILD_NUMBER` or `FAULT_MODE` in either Azure slot, including sticky settings. The release travels with the code. After a swap, Green remains Green in production and Blue remains Blue in staging.

## Azure App Service setup for the next stage

Choose a Linux App Service plan supporting [deployment slots](https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots), create a staging slot and use the [Node.js 22 runtime](https://learn.microsoft.com/en-us/azure/app-service/configure-language-nodejs) with startup command `npm start`. Node binds to `0.0.0.0` on the supplied `PORT`. No environment file or process manager is required.

Configure both slots for [ZIP deployment with build automation](https://learn.microsoft.com/en-us/azure/app-service/deploy-zip) and swap warm-up.

```text
SCM_DO_BUILD_DURING_DEPLOYMENT=true
WEBSITE_SWAP_WARMUP_PING_PATH=/health
WEBSITE_SWAP_WARMUP_PING_STATUSES=200
```

Deploy the source ZIP with remote build enabled so dependencies install on Linux. Leave run-from-package disabled. Never upload macOS `node_modules`. Set App Service Health Check to `/health`. Warm-up checks basic request readiness. Red passes because the process can serve requests. A normal pipeline should also require HTTP 200 and a valid success report with a fresh ID from staging's `/api/report` before promoting a release.

### Planned experiments

1. **Traditional deployment** — monitor the production report URL while deploying Green directly over Blue. Record failed probes and latency.
2. **Blue-green deployment** — restore Blue, deploy Green to staging, verify all four endpoints and swap. Keep monitoring production and confirm both slots' versions afterward.
3. **Faulty release** — in the isolated demo only, verify that Red passes health and fails the report check in staging. Deliberately bypass the functional gate for this exercise and swap Red into production. Compare the healthy page with failed report requests.
4. **Emergency rollback** — keep the previous Green build in staging. Swap back immediately, verify a fresh production report and record recovery time. Compare sampled results with the direct deployment.

## HTTP API

Every application response carries `X-App-Version` and `X-App-Environment`, including errors. Responses use `Cache-Control: no-store`.

| Request | Result |
| --- | --- |
| `GET /` | 200 HTML release display |
| `GET /health` | 200 JSON with name, version, environment, serverTimestamp, uptimeSeconds and healthy status, even in fault mode |
| `GET /api/version` | 200 with release, commit, build, uptime, UTC timestamp and platform. Its healthy status describes the version endpoint only. |
| `GET /api/report` | 200 with a new JSON report or 500 with a structured error when `FAULT_MODE=true`. |

```sh
curl -i http://localhost:8080/
curl -i http://localhost:8080/health
curl -i http://localhost:8080/api/version
curl -i http://localhost:8080/api/report
```

The UI shows `Azure App Service` when [App Service environment variables](https://learn.microsoft.com/en-us/azure/app-service/reference-app-settings) include a nonempty `WEBSITE_SITE_NAME` or `WEBSITE_INSTANCE_ID`. Otherwise it shows `Local`. The API returns the platform label without exposing the underlying values.

### Generate System Report

Select **Generate System Report** to test the feature. Until you do, the report status reads **Not tested** even when infrastructure is healthy and the version API returns 200. The browser sends one request per click and disables the button while waiting. A change in version, environment, commit or build clears the result and cancels any pending request.

Blue and Green generate a fresh UUID and UTC timestamp on the server for every request. The report includes the application name, release, environment, uptime in seconds, commit, build number and success status. Nothing is stored on the server. **Copy Report JSON** and **Download Report JSON** use the same displayed snapshot without making another request. Clipboard access may require localhost or HTTPS and browser permission.

On Red, the page remains connected and shows **Healthy** and **200 OK** alongside **Failed · HTTP 500** after the first attempt. Use **Retry** to repeat the transaction. A network failure or timeout has its own message. The report API returns this error in fault mode.

```json
{
  "status": "error",
  "code": "REPORT_GENERATION_FAILED",
  "message": "Report generation is unavailable for this release.",
  "version": "3.0.0",
  "environment": "red"
}
```

## Terminal availability monitor

Run the monitor from the repository root. It needs Bash 3.2 or later, curl with fractional timeouts, and standard macOS or Linux tools. It runs independently of Node.js and the frontend.

```sh
bash monitoring/monitor.sh
bash monitoring/monitor.sh --url http://localhost:8080/api/report --interval 0.5 --timeout 2
bash monitoring/monitor.sh --help
```

| Option | Default | Effect |
| --- | --- | --- |
| `--url` | `http://localhost:8080/api/report` | Probe this exact HTTP or HTTPS URL with GET. Include the path. |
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
4. Stop Green and run `npm run start:faulty`. Click **Generate System Report**. Expect HTTP 500 with red release headers while both `/health` and `/api/version` return 200. Restore Green to demonstrate rollback.
5. Press Ctrl+C in terminal 2 to print the summary. Stop the application separately in terminal 1.

The gap between local server processes demonstrates downtime. Live traffic routing comes in a later stage.

### Azure App Service

Replace the example hostname with the actual production hostname. Keep that URL fixed during the swap. Use the staging hostname separately for candidate checks.

```sh
bash monitoring/monitor.sh --url https://example.azurewebsites.net/api/report --interval 0.5 --timeout 3
```

The URL is visible in the header and shell history. Keep credentials and secrets out of it. Monitor `/api/report` for the demo. A successful `/health` probe only establishes infrastructure health.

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

By default each probe generates a real report. The percentage measures the HTTP success rate of this synthetic transaction. It cannot establish overall infrastructure availability or validate report contents. To check a different endpoint, supply its full URL with `--url`.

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

- `node --test tests/server.test.js` checks configuration, frontend assets, headers, caching and all three API endpoints for all three presets.
- `node --test tests/monitor.test.js` uses local HTTP fixtures to check release transitions, failures, recovery, timeouts, argument validation and shutdown. It requires Bash and curl and uses only built-in Node.js modules.

After generating all three ZIPs, run the integration suite with `unzip`, ports 18691–18693 free and npm registry or cache access.

```sh
node --test scripts/verify-releases.js
```

It inspects the file lists, extracts each ZIP separately, runs `npm ci --omit=dev` and `npm start`, and checks status codes, headers and release data with simulated App Service variables. Local tests cannot verify Azure slot swaps.

## Optional local Docker development

Docker is independent of App Service deployment and ZIP packaging.

Run these commands from the repository root with Docker running. The three releases can run side by side on separate loopback ports. Each URL reaches one fixed release, so this exercise does not switch traffic.

### Build the images

The Dockerfile uses `node:22-alpine` and installs production dependencies in `/app` with `npm ci --omit=dev`. Docker can reuse that layer when only application files or release settings change. The build context includes the npm manifests, server JavaScript and browser assets. The monitor runs on the host.

```sh
commit=$(git rev-parse --short HEAD)
build=local-$(date -u +%Y%m%d%H%M%S)
echo "$commit $build"
docker build --build-arg GIT_COMMIT="$commit" --build-arg BUILD_NUMBER="$build" -t switchlab:1.0.0 .
docker build --build-arg GIT_COMMIT="$commit" --build-arg BUILD_NUMBER="$build" \
  --build-arg APP_VERSION=2.0.0 --build-arg APP_ENVIRONMENT=green -t switchlab:2.0.0 .
docker build --build-arg GIT_COMMIT="$commit" --build-arg BUILD_NUMBER="$build" \
  --build-arg APP_VERSION=3.0.0 --build-arg APP_ENVIRONMENT=red --build-arg FAULT_MODE=true -t switchlab:3.0.0 .
```

The image defaults are Blue with fault mode off. Without build metadata, the commit and build number default to `local`. The commands above record the current short Git commit and a shared UTC build identifier. Tags identify images locally. The application reads its release information from environment variables.

All five build arguments become runtime defaults. Supply `-e NAME=value` before the image name to override any of them. For example, after cleanup you can run `docker run --rm -p 127.0.0.1:8081:8080 -e FAULT_MODE=true switchlab:1.0.0` to simulate a failure on Blue. The same validation rules apply as in [Configuration](#configuration). Keep credentials out of build arguments and image metadata.

On Apple Silicon, use the native Linux ARM64 Docker engine without a platform override.

### Run all three releases

```sh
docker run -d --name switchlab-blue -p 127.0.0.1:8081:8080 switchlab:1.0.0
docker run -d --name switchlab-green -p 127.0.0.1:8082:8080 switchlab:2.0.0
docker run -d --name switchlab-faulty -p 127.0.0.1:8083:8080 switchlab:3.0.0
```

| Container | Browser URL | Image | Host → container | `/` | `/health` | `/api/version` | `/api/report` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| switchlab-blue | [Blue](http://localhost:8081) | `switchlab:1.0.0` | 8081 → 8080 | 200 | 200 | 200 | 200 |
| switchlab-green | [Green](http://localhost:8082) | `switchlab:2.0.0` | 8082 → 8080 | 200 | 200 | 200 | 200 |
| switchlab-faulty | [Red](http://localhost:8083) | `switchlab:3.0.0` | 8083 → 8080 | 200 | 200 | 200 | 500 |

The server listens on `0.0.0.0` inside the container. The host publishes only to loopback. If you override `PORT`, update the right-hand port in the mapping too.

### Verify health and release headers

Docker runs a Node.js fetch against the internal `/health` endpoint. It expects HTTP 200, with a 10-second interval, a 3-second timeout, a 5-second start period and three retries. Allow the first check to finish. All three should become healthy. The faulty release deliberately keeps infrastructure health green while its report endpoint fails.

```sh
docker inspect --format '{{.Name}} {{.State.Health.Status}}' switchlab-blue switchlab-green switchlab-faulty
for port in 8081 8082 8083; do
  for endpoint in / /health /api/version /api/report; do
    echo "GET localhost:$port$endpoint"
    curl -sS -D - -o /dev/null "http://localhost:$port$endpoint"
  done
  curl -sS "http://localhost:$port/api/version"
  echo
done
```

Check `X-App-Version` and `X-App-Environment` on every response, including Red's HTTP 500 from `/api/report`. Compare the JSON commit and build fields with the values used during the build.

### Monitor the containers

Use separate terminals or press Ctrl+C for a summary before running the next command.

```sh
bash monitoring/monitor.sh --url http://localhost:8081/api/report
bash monitoring/monitor.sh --url http://localhost:8082/api/report
bash monitoring/monitor.sh --url http://localhost:8083/api/report
```

Expect successful probes on Blue and Green. Red should report an outage, HTTP 500 and no successful latency samples.

### Rehearse rollback on one port

Keep the three containers above running. Use a separate demonstration container on a free port 8080. Run these commands in one terminal.

```sh
docker run -d --name switchlab-demo -p 127.0.0.1:8080:8080 switchlab:2.0.0
bash monitoring/monitor.sh
```

Open [localhost:8080](http://localhost:8080) and generate a report. Keep the page and monitor running. In a second terminal, replace Green with Red.

```sh
docker stop -t 15 switchlab-demo && docker rm switchlab-demo
docker run -d --name switchlab-demo -p 127.0.0.1:8080:8080 switchlab:3.0.0
```

Wait for v3.0.0 and **Not tested**, then generate a report. Compare the failed transaction with the two healthy endpoints. Roll back in the second terminal.

```sh
docker stop -t 15 switchlab-demo && docker rm switchlab-demo
docker run -d --name switchlab-demo -p 127.0.0.1:8080:8080 switchlab:2.0.0
```

Watch for **SERVICE RECOVERED**, then generate a new report on Green. Local replacement can cause connection failures while the port is unbound. The measured failure period can include this gap. Press Ctrl+C in the monitor terminal and run `docker stop -t 15 switchlab-demo && docker rm switchlab-demo` to clean up the demonstration.

### Inspect the images and processes

```sh
docker image ls switchlab
docker image inspect --format '{{index .RepoTags 0}} {{.Os}}/{{.Architecture}} {{.Size}} bytes {{.Config.User}}' \
  switchlab:1.0.0 switchlab:2.0.0 switchlab:3.0.0
for name in switchlab-blue switchlab-green switchlab-faulty; do
  docker exec "$name" id
  docker exec "$name" npm ls --omit=dev --depth=0
  docker exec "$name" ls -a /app
done
```

The non-root `node` user runs the server directly as PID 1 with `NODE_ENV=production`. Image layers are shared across tags, so adding individual disk usage figures overstates total storage.

### Stop and remove the demo containers

Stop the host monitors with Ctrl+C first. Docker sends SIGTERM to Node. Allow 15 seconds for the application's 10-second shutdown window. Confirm exit code 0 before removing the containers. These commands preserve the images.

```sh
docker stop -t 15 switchlab-blue switchlab-green switchlab-faulty
docker inspect --format '{{.Name}} exit={{.State.ExitCode}}' switchlab-blue switchlab-green switchlab-faulty
docker rm switchlab-blue switchlab-green switchlab-faulty
```
