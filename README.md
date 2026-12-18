# SwitchLab

**Zero Downtime: Engineering Blue-Green Deployments on Azure**

![Azure App Service](https://img.shields.io/badge/Azure-App%20Service%20Linux-0078D4)
![GitHub Actions](https://img.shields.io/badge/GitHub-Actions-24292F)
![Node.js 22](https://img.shields.io/badge/Node.js-22-31783E)
![Express 5](https://img.shields.io/badge/Express-5-444444)
![Bash](https://img.shields.io/badge/Bash-curl-385D45)

Deploy a working web app, watch live requests during a release, then recover from a broken feature without rebuilding. You can complete this lab independently using a browser and two terminal windows.

[Architecture](#architecture) · [Prerequisites](#prerequisites) · [Local setup](#local-setup) · [Monitor](#continuous-http-monitoring) · [Azure](#create-azure-infrastructure) · [GitHub and OIDC](#configure-github-actions-and-azure-authentication) · [Deploy Blue](#deploy-blue-to-production)

[1 · Downtime](#experiment-1--traditional-deployment) · [2 · Blue-green](#experiment-2--blue-green-deployment) · [3 · Fault](#experiment-3--deploy-a-broken-release) · [4 · Rollback](#experiment-4--emergency-rollback) · [Results](#results) · [Troubleshooting](#troubleshooting) · [Cleanup](#cleanup-and-cost-management)

## Project overview

Imagine submitting an assignment during a release. If the server stops, you may lose access. If the page loads but the submission fails, the service is still unusable for you.

SwitchLab uses **Generate System Report** as the task a user needs to complete. A Bash script repeatedly requests that same feature while you change what runs in Azure. The browser shows which release answered and whether the server is healthy.

A **blue-green deployment** keeps the current release serving users while you prepare another in a separate hosting location. Azure App Service calls these locations **slots**. Test the candidate at its staging address, then swap it into production. Keep the previous version ready in staging so you can swap back if users encounter errors.

## Learning objectives

By the end you can:

- Explain deployment downtime and draw the traffic path before and after a blue-green swap.
- Create a Linux Web App and staging slot, then authorize GitHub Actions with OpenID Connect (OIDC).
- Package and deploy three releases, monitor HTTP requests and perform a slot swap.
- Diagnose a functional failure, roll back and interpret sampled availability, latency and recovery time.

## Architecture

### From source to production

```mermaid
flowchart TD
  D[Developer] --> R[GitHub repository]
  R -->|Manual run| A[GitHub Actions]
  A --> T[Automated tests] --> Z[Release ZIP artifact]
  Z --> J[Deploy job]
  J -->|OIDC authentication| I[Microsoft Entra ID]
  I -->|Short-lived access token| J
  subgraph Web["Azure App Service on Linux"]
    P[Production slot]
    S[Staging slot]
  end
  J -->|Blue workflow| P
  J -->|Green or faulty input| S
  U[End users] -.->|HTTPS| P
  M[Terminal monitor] -.->|GET /api/report| P
```

Solid arrows show build, authentication and deployment steps. Dotted arrows show requests to the production address. Each workflow deploys to one slot. You control swaps in the Azure portal.

### Before the swap

```mermaid
flowchart LR
  U[Production domain] -->|100%| P["Production · Blue v1.0.0"]
  V[Staging domain] --> S["Staging · Green v2.0.0 · 0% production traffic"]
  style P fill:#123D85,color:#FFFFFF,stroke:#69ACFF
  style S fill:#105337,color:#FFFFFF,stroke:#50CF92
```

Students can open staging directly while every normally routed production request goes to Blue.

### After the swap

```mermaid
flowchart LR
  U[Production domain] -->|100%| P["Production · Green v2.0.0"]
  V[Staging domain] --> S["Staging · Blue v1.0.0 · 0% production traffic"]
  style P fill:#105337,color:#FFFFFF,stroke:#50CF92
  style S fill:#123D85,color:#FFFFFF,stroke:#69ACFF
```

The addresses stay fixed. The release serving each address changes. No traffic percentage adjustment is needed.

### Fault and recovery

```mermaid
flowchart TD
  G["Production · Green v2.0.0 · HTTP 200"] -->|Deploy Red to staging| S["Staging · Red v3.0.0 · report fails"]
  S -->|Deliberate lab swap| R["Production · Red · report HTTP 500"]
  R -->|Swap staging back into production| B["Production · Green · report HTTP 200"]
  style G fill:#105337,color:#FFFFFF,stroke:#50CF92
  style B fill:#105337,color:#FFFFFF,stroke:#50CF92
  style S fill:#841D30,color:#FFFFFF,stroke:#FF8C99
  style R fill:#841D30,color:#FFFFFF,stroke:#FF8C99
```

Green remains available in staging during the failure. The reverse swap restores report generation.

## Application releases

| Release | Version | Status | Website | Health | Version API | Report API |
| --- | --- | --- | --- | --- | --- | --- |
| 🔵 Blue | 1.0.0 | Working | 200 | 200 | 200 | 200 |
| 🟢 Green | 2.0.0 | Working | 200 | 200 | 200 | 200 |
| 🔴 Red | 3.0.0 | Intentionally faulty | 200 | 200 | 200 | **500** |

All numbers in the last four columns are HTTP status codes. On Blue and Green, **Generate System Report** creates a fresh ID and UTC timestamp with the release, uptime, commit and build. **Copy Report JSON** and **Download Report JSON** reuse that result.

Red deliberately fails only the report request. The process can serve the page and answer health probes while the task a user cares about fails. This is why you will test both readiness and functionality.

## Prerequisites

| Tool or account | Purpose | Official source | Check |
| --- | --- | --- | --- |
| Git | Clone your fork | [Git downloads](https://git-scm.com/downloads) | `git --version` |
| GitHub account | Own a fork and run Actions | [Sign up](https://github.com/signup) | Can create a fork |
| Azure subscription | Create the app, identity and role assignment | [Azure for Students](https://azure.microsoft.com/free/students/) | Check **Subscriptions** in the portal |
| Node.js 22 | Run the server and tests | [Node.js 22 downloads](https://nodejs.org/dist/latest-v22.x/) | `node -v` shows `v22.x` |
| npm | Install locked dependencies | [Install with Node.js](https://docs.npmjs.com/downloading-and-installing-node-js-and-npm) | `npm -v` |
| Bash 3.2+ | Run monitoring and packaging scripts | [GNU Bash](https://www.gnu.org/software/bash/) | `bash --version` |
| curl | Send HTTP probes | [curl downloads](https://curl.se/download.html) | `curl --version` |
| ZIP and unzip | Optional local artifact checks | [Info-ZIP](https://infozip.sourceforge.net/) | `zip -v` and `unzip -v` |
| Modern browser | Use the portal, GitHub and SwitchLab | [Firefox](https://www.mozilla.org/firefox/new/) | Open [Azure portal](https://portal.azure.com/) |
| VS Code (optional) | Explore the source | [Download](https://code.visualstudio.com/download) | `code --version` if on PATH |

Use the latest 22.x patch. On **macOS**, use Terminal and invoke scripts with `bash` even if your shell is zsh. On **Linux**, install missing tools through your distribution. On **Windows**, [install WSL](https://learn.microsoft.com/windows/wsl/install), open Ubuntu, install Node.js 22 inside WSL and keep your clone in your Linux home directory. Use your regular browser.

For Ubuntu or Debian, install missing command-line utilities with:

```bash
sudo apt update
sudo apt install git bash curl zip unzip
```

> [!WARNING]
> **Azure can charge your subscription.** Free and Basic plans do not support [deployment slots](https://learn.microsoft.com/azure/app-service/deploy-staging-slots). Start with **Standard S1**, the smallest Standard size, if available. Check [Linux pricing](https://azure.microsoft.com/pricing/details/app-service/linux/) for your region and remaining credits before creating anything. If S1 is unavailable, compare supported regions and eligible plans first. Complete [cleanup](#cleanup-and-cost-management) promptly.

**Checkpoint** — You can complete the local exercises without Azure. For the cloud lab you need permission to create resources and assign roles on your lab app. Ask your subscription administrator if role assignment is restricted.

## Repository structure

```text
switchlab/
├── .github/workflows/
│   ├── main_app-switchlab.yml    Blue to production
│   └── deploy-staging.yml        Green or Red to staging
├── src/
│   ├── server.js                 Express routes and shutdown
│   └── config.js                 Settings and release validation
├── public/
│   ├── index.html                Page and report controls
│   ├── app.js                    Browser polling and reports
│   └── style.css                 Layout and release themes
├── releases/
│   ├── blue.env                  Blue preset
│   ├── green.env                 Green preset
│   └── faulty.env                Red preset
├── monitoring/monitor.sh         Continuous HTTP probes
├── scripts/
│   ├── package-release.sh        Build a release ZIP
│   └── verify-releases.js        Test extracted ZIPs
├── tests/
│   ├── server.test.js            Application tests
│   └── monitor.test.js           Monitoring tests
├── package.json                  npm commands and dependencies
└── package-lock.json             Locked dependency versions
```

## Local setup

Run each command in the same terminal unless instructed otherwise. Replace uppercase placeholders throughout the guide with your own values.

1. **Fork.** Open [SwitchLab on GitHub](https://github.com/kavinduumayanga/switchlab), select **Fork**, choose your account, keep `switchlab` as the name and select **Create fork**. Confirm your username appears above the files.
2. **Clone your fork.** Replace `YOUR-USERNAME` with your GitHub login.

   ```bash
   git clone https://github.com/YOUR-USERNAME/switchlab.git
   ```

3. **Enter the project.** Confirm the current branch is `main`.

   ```bash
   cd switchlab
   git branch --show-current
   ```

4. **Install dependencies.** npm uses the lockfile to install Express and its dependencies.

   ```bash
   npm ci
   ```

5. **Run the tests.** Leave port 8080 free. Resolve any failures before proceeding.

   ```bash
   npm test
   ```

6. **Start Blue.** Leave this process running.

   ```bash
   npm run start:blue
   ```

7. **Open [localhost:8080](http://localhost:8080).** Expect 🔵 Blue v1.0.0, **Local**, **Healthy**, **200 OK** and a report status of **Not tested**.
8. **Generate a System Report.** Select **Generate System Report**. Check for **Success · HTTP 200** and a report ID. Generate again to see a different ID.
9. **Test Green.** Press **Ctrl+C** in the server terminal. Run the following command and keep the browser tab visible. Expect 🟢 Green v2.0.0 and a reset report status. Generate another successful report.

   ```bash
   npm run start:green
   ```

10. **Test Red.** Press **Ctrl+C**, then run the faulty preset. Expect 🔴 Red v3.0.0. Select **Generate System Report** and try **Retry**. Both show **Failed · HTTP 500** while health stays green.

    ```bash
    npm run start:faulty
    ```

11. **Restore Green.** Press **Ctrl+C**, restart Green and confirm a new report succeeds. Leave it running for the monitor exercise.

    ```bash
    npm run start:green
    ```

> [!TIP]
> The page polls `/health` and `/api/version` independently every 500 ms, skipping a poll when its previous request is pending. It keeps the last known release visible during an outage. Check the connection indicator and allow time for a fresh response.

## Continuous HTTP monitoring

Open a second terminal in the project root. With Green running locally, start the default probe.

```bash
bash monitoring/monitor.sh
```

Expect `200`, `green` and `v2.0.0`. The default URL is `http://localhost:8080/api/report`. Stop the server in terminal one, observe a failure, then restart it with `npm run start:green`. Look for `SERVICE RECOVERED`. Press **Ctrl+C** in terminal two to print the summary, then stop the local server in terminal one.

### Production monitor

Save this command for the cloud experiments. After deploying Blue, copy **Default domain** from your production Web App's **Overview**. Replace `YOUR-PRODUCTION-DOMAIN` with the hostname only. Keep the same production address across all swaps.

```bash
bash monitoring/monitor.sh \
  --url https://YOUR-PRODUCTION-DOMAIN/api/report \
  --interval 0.5 \
  --timeout 5
```

Each curl request finishes before the next delay starts. The script waits 0.5 seconds **after** each probe. The example allows five seconds per request, compared with the default two. A slow request therefore reduces the sampling frequency. Use `bash monitoring/monitor.sh --help` for options.

The monitor measures report generation. A probe of `/health` alone would miss Red's failure. It discards the response body and reads `X-App-Environment` and `X-App-Version` even on HTTP errors. A dash means a header was unavailable.

**Illustrative output** showing the format of a release change:

```text
TIME       HTTP       ENVIRONMENT    VERSION         LATENCY
10:20:31   200        blue           v1.0.0          82.4 ms
10:20:32  RELEASE CHANGE DETECTED: v1.0.0 -> v2.0.0
10:20:32  ENVIRONMENT CHANGE DETECTED: blue -> green
10:20:32   200        green          v2.0.0          87.1 ms
```

| Summary field | How to interpret it |
| --- | --- |
| Total requests | Finished probes. Ctrl+C discards an unfinished probe. |
| Successful / failed | A completed 2xx transfer succeeds. Redirects, other HTTP errors, timeouts and connection failures count as failures. |
| Request availability | Percentage of finished probes that succeeded. |
| Successful latency | Average, minimum and maximum curl transfer time for successes in milliseconds. Each row shows that individual attempt. |
| Observed failure episodes | `OUTAGE DETECTED` starts an episode. The next success triggers `SERVICE RECOVERED`. |
| Longest / total observed failure | Estimated time from the first failed completion to recovery or shutdown, measured in whole seconds. Short failures can show `0s`. |
| Release changes | Transitions between known versions. Environment changes are logged separately. |

> [!NOTE]
> A successful sample does not validate the JSON body. A run with no failures cannot guarantee that every user request succeeded. Interruptions between samples and problems on your own network can change the picture.

## Create Azure infrastructure

Use the portal for every Azure step. Create **only production** now. You will add staging in experiment 2.

1. **Sign in** to the [Azure portal](https://portal.azure.com/). Check the directory and subscription. Use a dedicated lab subscription or one approved for this work.
2. **Create a resource group.** Search for **Resource groups → Create**. Choose your subscription, enter `rg-switchlab-lab`, choose a supported region, then **Review + create → Create**. Use a fresh group if this name already contains other work.
3. **Create a Web App.** Search for **App Services → Create → Web App**. Use the following values on **Basics**. The portal may ask for the runtime before showing plans.

   | Field | Value |
   | --- | --- |
   | Subscription and resource group | Your lab subscription and `rg-switchlab-lab` |
   | Name | `app-switchlab-<unique-name>` with the entire suffix placeholder replaced by a unique lowercase name |
   | Publish | Code |
   | Operating system | Linux |
   | Runtime stack | Node.js 22 LTS |
   | Region | A region available to your subscription with a slot-capable plan |

4. **Configure the plan.** Under Linux plan, create a dedicated plan such as `asp-switchlab-lab`. Open the pricing selector, choose **Standard S1** if available and check the estimated charge. Avoid selecting a shared departmental plan.
5. **Confirm runtime and create.** Verify Linux and Node.js 22. Leave continuous deployment disabled and public access enabled for this isolated demo. Skip optional paid monitoring services. Select **Review + create → Create → Go to resource** after deployment finishes. Under **Settings → Configuration**, find the stack/startup settings, confirm Node 22 and set **Startup Command** to `npm start`. Save or apply. The server uses Azure's supplied `PORT`.
6. **Set application variables.** Open **Settings → Environment variables → App settings**. Select **Add** for each row, enter name and value separately, then **Apply** and confirm changes. Allow the app to restart.

   | Name | Value | Purpose |
   | --- | --- | --- |
   | `SCM_DO_BUILD_DURING_DEPLOYMENT` | `true` | Enable [build automation for a source ZIP](https://learn.microsoft.com/azure/app-service/deploy-zip) so Azure installs dependencies. |
   | `WEBSITE_SWAP_WARMUP_PING_PATH` | `/health` | Probe this path when warming the incoming release. |
   | `WEBSITE_SWAP_WARMUP_PING_STATUSES` | `200` | Require HTTP 200 from that warm-up probe. |

7. **Enable Health Check.** Open **Monitoring → Health check**, enable it, enter `/health` and save. This recurring instance check is separate from swap warm-up. An empty app may fail checks until Blue is deployed.
8. **Verify the resource.** On **Overview**, confirm the correct subscription, plan, Linux runtime and **Running** state. Save the **app name** for the workflows and the **Default domain** for browser and curl requests. Azure can append extra characters and a regional suffix. Copy the displayed hostname exactly.

> [!IMPORTANT]
> Keep `APP_VERSION`, `APP_ENVIRONMENT`, `FAULT_MODE`, `GIT_COMMIT` and `BUILD_NUMBER` absent from Azure settings in both slots. Each ZIP includes these fields in `release.json`. Process variables take precedence and can mask the deployed version. A colour belongs to the release wherever it runs.

**Checkpoint** — You have one Web App with a production address and no staging slot. A placeholder page or startup error before the first deployment is possible. Verify SwitchLab itself after deploying Blue.

## Configure GitHub Actions and Azure authentication

Your fork needs its own Azure trust relationship. The deploy job requests a short-lived GitHub OIDC token using `id-token: write`. Microsoft Entra ID checks the issuer, subject and audience, then issues an Azure access token for your managed identity. The identity's role determines what it can deploy. You do not need a client password or publish profile.

### 1. Enable the existing workflows

1. Open **your fork → Actions**. Review the workflows and select **I understand my workflows, go ahead and enable them** if prompted.
2. If necessary, check **Settings → Actions → General → Actions permissions**. Your policy must allow the referenced GitHub and Azure actions. Contact your administrator if the setting is locked.
3. Confirm both workflows appear. Leave them idle until the steps below are complete. Skip Deployment Center workflow generation.

| Workflow | File | Manual selection | Destination |
| --- | --- | --- | --- |
| SwitchLab - Deploy Blue to Production | [main_app-switchlab.yml](.github/workflows/main_app-switchlab.yml) | `main`, no release input | `Production` |
| SwitchLab - Deploy to Staging | [deploy-staging.yml](.github/workflows/deploy-staging.yml) | `main`, `green` (default) or `faulty` | `staging` |

### 2. Create a user-assigned managed identity

1. In Azure, search **Managed Identities** and select **Create** for a user-assigned managed identity.
2. Choose your lab subscription, `rg-switchlab-lab` and region. Name it `id-switchlab-actions`. Select **Review + create → Create**, then open the identity.
3. Copy **Client ID** from the identity's **Overview**. The object or principal ID is a different value.
4. In the same directory, open **Microsoft Entra ID → Overview** and copy **Tenant ID**. Under **Subscriptions → your lab subscription → Overview**, copy **Subscription ID**. Keep all three values available privately.

### 3. Determine your fork's exact OIDC subject

Both deploy jobs run on the branch you select. Neither declares a GitHub environment. Use a **branch** subject for `main`, even for Azure staging.

1. Copy the exact owner and repository name from your fork. For a public fork, open `https://api.github.com/repos/OWNER/REPO` in the browser after replacing both placeholders.
2. Find the top-level `id` for the repository and `owner.id` inside the `owner` object. Check `full_name` first. Ignore IDs under `parent` and `source`.
3. Check [GitHub's subject rules](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims). On GitHub.com, repositories created after July 15, 2026 use the immutable format by default. Older repositories may use it after an opt-in, rename or transfer. Check with the owner if an organization customizes subjects.

| Format | Subject to match exactly |
| --- | --- |
| Immutable IDs | `repo:OWNER@OWNER-ID/REPO@REPO-ID:ref:refs/heads/main` |
| Earlier default | `repo:OWNER/REPO:ref:refs/heads/main` |

For a fork named `switchlab`, the immutable pattern is `repo:YOUR-USERNAME@OWNER-ID/switchlab@REPO-ID:ref:refs/heads/main`. Use the literal `@` separators and numeric IDs for the immutable format. Replace `OWNER` with the user or organization that owns **your fork**. Preserve capitalization. The **Login to Azure** log in the first run provides a final check of the actual subject.

### 4. Add the federated credential

1. Open **Managed Identities → id-switchlab-actions → Federated credentials → Add credential**.
2. Select **GitHub Actions deploying Azure resources** if offered. Enter the fork owner under **Organization** (your username for a personal fork), repository name, entity type **Branch** and branch `main`.
3. Compare the generated subject with the exact string above. If it differs or the template is unavailable, choose **Other issuer** and use **Explicit subject identifier** when a type is requested. Enter the exact values below.

   | Credential field | Value |
   | --- | --- |
   | Issuer | `https://token.actions.githubusercontent.com` |
   | Subject identifier | Your fully substituted branch subject from step 3 |
   | Audience | `api://AzureADTokenExchange` |
   | Name | `switchlab-main` |

4. Select **Add** or **Create**. Reopen the credential to verify the three matching fields. One exact branch credential covers both workflows. Restrict who can change code on `main` because workflows running there can request this identity.

### 5. Grant deployment access to this Web App

1. Open the **production Web App → Access control (IAM) → Add → Add role assignment**.
2. Search for **Website Contributor**, select the role, then select **Next**.
3. Under **Assign access to**, choose **Managed identity → Select members**. Choose the subscription and **User-assigned managed identity**, pick `id-switchlab-actions` and select **Select**.
4. Select **Review + assign** and confirm. Under **Role assignments**, find the identity at this Web App's scope. Its child staging slot will inherit the assignment. Allow time for permission propagation.

If **Add role assignment** is unavailable, ask someone with role-assignment permission at this scope to complete the step. The lab identity needs access only to the Web App and its slots.

### 6. Add the three GitHub repository secrets

Open **your fork → Settings → Secrets and variables → Actions → Secrets → New repository secret**. Add one entry per row. Both YAML files use the same generated names. Copy the full name, including its suffix, from the corresponding `secrets.` reference in **Login to Azure**. Omit `secrets.` and the expression braces.

| Workflow input | Secret name to copy from your YAML | Value from your Azure account |
| --- | --- | --- |
| `client-id` | Full name beginning `AZUREAPPSERVICE_CLIENTID_` | Managed identity Client ID |
| `tenant-id` | Full name beginning `AZUREAPPSERVICE_TENANTID_` | Microsoft Entra Tenant ID |
| `subscription-id` | Full name beginning `AZUREAPPSERVICE_SUBSCRIPTIONID_` | Lab Subscription ID |

Select **Add secret** each time. Compare the three saved names with **both files**. The prefixes alone will not work. Keep values out of source files and screenshots.

### 7. Point both workflows at your app

1. In your fork, open **Code → main → .github → workflows → main_app-switchlab.yml**. Select the pencil icon.
2. In the final deployment step, change only `app-name` to the Web App **resource name** from Azure. Keep the existing indentation. Replace the placeholder in this example.

   ```yaml
   app-name: 'YOUR-WEB-APP-NAME'
   slot-name: 'Production'
   ```

3. Select **Commit changes** and save to your fork's `main` branch. If branch protection requires review, merge the change into `main` before running.
4. Repeat in `deploy-staging.yml`. Use the same parent app name. Keep the staging slot separate.

   ```yaml
   app-name: 'YOUR-WEB-APP-NAME'
   slot-name: staging
   ```

5. Verify both files on `main`. Keep `workflow_dispatch`, `id-token: write`, the secret references, package paths and release choices unchanged. Saving the edits does not deploy anything.

**Checkpoint** — Two manual workflows, one trusted branch, one identity, one app-scoped role and three repository secrets are ready. The first production run will test authentication and deployment separately.

## Deploy Blue to production

1. In your fork, open **Actions → SwitchLab - Deploy Blue to Production → Run workflow**.
2. Select branch **main**, then select **Run workflow**. Open the new run and follow both jobs.
3. In **Build and Test**, GitHub checks out your fork, selects Node.js 22, runs `npm ci` and `npm test`, packages Blue and uploads `dist/switchlab-1.0.0.zip` as the artifact `switchlab-blue`.
4. In **Deploy Blue to Production**, the runner downloads the artifact. Expand **Login to Azure**. Verify the subject belongs to your fork and `refs/heads/main` and the login succeeds. If it fails, [check OIDC](#troubleshooting) before retrying.
5. Confirm **Deploy to Azure App Service** succeeds. Wait for Azure to install dependencies and start the app. Open **Overview → Browse** and check for 🔵 Blue v1.0.0 and **Azure App Service**.

### Verify a slot

In a terminal, replace the hostname below with the exact production domain. Reuse this block with the staging domain when checking staging. Keep the monitor in a separate terminal.

```bash
BASE=https://YOUR-PRODUCTION-DOMAIN
curl -i "$BASE/"
curl -i "$BASE/health"
curl -i "$BASE/api/version"
curl -i "$BASE/api/report"
```

Look for HTTP 200 on all four responses, `X-App-Version: 1.0.0` and `X-App-Environment: blue`. Check the version JSON for the build and commit. Select **Generate System Report** in the browser and verify a fresh ID.

**Starting state** — Production serves 🔵 Blue v1.0.0. Staging does not exist. Reports succeed. Keep the production tab open.

## Experiment 1 — Traditional deployment

**Objective** — Simulate the downtime window of a stop-and-replace deployment. Start with 🔵 Blue v1.0.0 in production and no staging slot.

1. Open production and generate a successful System Report.
2. Start **run 1** with the [production monitor command](#production-monitor). Wait for several `200 blue v1.0.0` rows.
3. In Azure, open **App Services → your production Web App → Overview**. Select **Stop** and confirm.
4. Watch the terminal until you see failed requests and `OUTAGE DETECTED`. The browser may retain the last known version. A platform response, timeout or connection failure is possible. No particular status code is guaranteed.
5. On **Overview**, select **Start**. Wait for Blue to return, then look for `SERVICE RECOVERED` and repeated HTTP 200 responses.
6. Generate another successful report. Press **Ctrl+C** in the monitor terminal and record run 1 in [Results](#results).

**What happened** — Stopping the only serving app left no ready replacement. Starting it brought back the same code. You simulated an interruption without deploying a new release.

**Checkpoint** — Production is still Blue, reports work and the summary shows what the monitor observed. Compare the failure duration with how long it took you to restart the app. Detection and startup both affect the result.

## Experiment 2 — Blue-green deployment

**Objective** — Release Green while Blue continues serving production. Start with 🔵 Blue v1.0.0 in production and no staging slot.

### Prepare staging

1. Start **run 2** with the [production monitor command](#production-monitor). Confirm successful Blue requests.
2. Open the production Web App in Azure. Select **Deployment → Deployment slots → Add** or **Add Slot**.
3. Enter `staging`. Under **Clone settings from**, select the production Web App. Select **Add** and wait for creation.
4. Check traffic routing. Production should receive **100%** of normal production traffic and staging **0%**. Leave the percentages unchanged. Direct visits to the staging hostname still work.
5. Open the staging resource and copy its own **Default domain**. Check Linux, Node.js 22, `npm start`, the three [application settings](#create-azure-infrastructure) and Health Check at `/health`. Correct any missing settings in staging. Cloning configuration does not copy the deployed files, so the new slot may be empty.

### Deploy and validate Green

6. In your fork, select **Actions → SwitchLab - Deploy to Staging → Run workflow**. Choose **main** and select **green** for **Select release to deploy**. Select **Run workflow**.
7. Wait for **Build and Test** and **Deploy to Staging** to succeed. This run packages `switchlab-2.0.0.zip` and transfers it as `switchlab-release`.
8. Open the staging domain in a separate tab. Expect 🟢 Green v2.0.0. [Verify all four paths](#verify-a-slot) on staging and generate a successful report.
9. Check the production tab and monitor. Blue should still return HTTP 200. Pause here if either release fails its checks.

### Swap and observe

10. Return to the parent Web App's **Deployment → Deployment slots → Swap**. Set **Source** to `staging` and **Target** to production. Review the configuration differences and confirm the incoming release is Green. Choose a normal swap and select **Start Swap** or **Swap**.
11. Watch the production terminal while Azure completes the operation. Leave the production URL unchanged. Wait for the portal to report completion and the responses to settle.
12. Verify 🟢 Green v2.0.0 on production and 🔵 Blue v1.0.0 on staging. Generate a **new production report** and check its version.
13. Press **Ctrl+C** and record run 2. Compare failures and latency with run 1.

**What happened** — Azure prepares the source instances with the relevant target settings and warms them before switching routing. The configured warm-up requires HTTP 200 from `/health`. The previous production release becomes available in staging.

**What to observe** — Continuous successful requests are the goal. Record any failures you actually see. Sequential probes can briefly reach different versions during the transition. Each version change produces a message, so several messages can represent a single swap. Confirm the operation in Azure and verify both addresses.

**Checkpoint** — Production is Green, staging is Blue and production reports succeed. Preparing a candidate at a separate address lets you test it before users receive it.

## Experiment 3 — Deploy a broken release

**Objective** — Show why a healthy process can still fail a user task. Start with 🟢 Green v2.0.0 in production and 🔵 Blue v1.0.0 in staging.

> [!CAUTION]
> A real release process should block promotion when the staging report check fails. Perform the deliberate swap below only in your own isolated lab with no real users. If you share this app, stop before promotion.

1. Start **run 3** with the [production monitor command](#production-monitor). Confirm repeated Green HTTP 200 responses.
2. In **Actions → SwitchLab - Deploy to Staging → Run workflow**, select **main** and **faulty**. Run it and wait for both jobs to succeed. The workflow deploys `switchlab-3.0.0.zip` to staging.
3. Open staging. Check for 🔴 Red v3.0.0. [Probe all four paths](#verify-a-slot) against the **staging** hostname.
4. Confirm the website, `/health` and `/api/version` each return 200. Select **Generate System Report**. Expect **Failed · HTTP 500** and `REPORT_GENERATION_FAILED` in the report API response.
5. Confirm production still generates a successful Green report. Check that your monitor targets production.
6. In this isolated lab only, open **Deployment slots → Swap**. Choose **staging → production**, review and start the swap. Wait for completion.
7. Watch for `red`, `v3.0.0`, HTTP 500 and `OUTAGE DETECTED`. Generate a report on the production page to reproduce the failure. Compare it with the healthy infrastructure indicator.

**What happened** — The automated tests expect Red to return 500 for reports, so this expected failure passes its test. The swap probe checks only readiness. Neither step requires this release to generate a successful report. A production smoke test should verify HTTP 200 and a valid report body before promotion.

**Checkpoint** — Production is Red and staging is Green. You have identified an application failure while the server still responds.

> [!IMPORTANT]
> **Keep run 3 running. Do not deploy anything else to staging.** Green is your working recovery copy. Continue directly to experiment 4.

## Experiment 4 — Emergency rollback

**Objective** — Recover without rebuilding. Start with 🔴 Red v3.0.0 in production, 🟢 Green v2.0.0 in staging and **run 3 still active**.

1. Open staging. Confirm Green v2.0.0 and generate a successful report. If Green is missing or fails, stop and investigate before swapping.
2. Open the parent Web App's **Deployment → Deployment slots → Swap**. Set **Source** to `staging` and **Target** to production. Review the changes and start the swap. The direction stays the same because Green now occupies staging.
3. Watch the running monitor. Identify the first Green HTTP 200 row and the `SERVICE RECOVERED` message. Wait for the portal to finish and several consistent Green successes.
4. Verify Green on production and generate a fresh report. Confirm Red is now in staging using its `/api/version` response.
5. Press **Ctrl+C**. Record run 3, including failure episodes and total observed failure time. This interval includes the time you spent diagnosing and initiating rollback.

**Checkpoint** — Production serves Green, staging serves Red and production report generation succeeds.

**What happened** — The first swap preserved Green. Swapping it back avoids a new build, dependency installation and deployment pipeline run. Azure still needs time to prepare and switch the slots. A swap cannot undo database migrations or external transactions. Those require their own recovery plan.

## Results

| Experiment | Production before | Production after | Expected HTTP behaviour | Key learning |
| --- | --- | --- | --- | --- |
| 1. Traditional | 🔵 Blue | 🔵 Blue | Failures during stop, then 200 | Stopping the only app creates a gap |
| 2. Blue-green | 🔵 Blue | 🟢 Green | Aim for continuous 200 responses | Warm and test before routing |
| 3. Broken release | 🟢 Green | 🔴 Red | Reports change from 200 to 500 | Health can miss a broken feature |
| 4. Rollback | 🔴 Red | 🟢 Green | Reports return to 200 | Preserve the last working release |

Copy this table into your notes. Use **Total observed failure** for duration and the first value under **Successful latency** for average latency.

| Monitoring run | Total requests | Successful | Failed | Availability (%) | Average latency (ms) | Observed failure (s) |
| --- | --- | --- | --- | --- | --- | --- |
| 1. Traditional deployment | | | | | | |
| 2. Blue-green deployment | | | | | | |
| 3. Fault and rollback | | | | | | |

**Request availability = 100 × successful requests ÷ total finished requests.** With no finished requests, availability is undefined. With no successes, successful latency is unavailable. Compare runs using the same endpoint, interval and timeout. How would your conclusions change if you had monitored only `/health`?

## Troubleshooting

<details>
<summary>Local runtime, dependencies and port conflicts</summary>

| Symptom | Likely cause and fix |
| --- | --- |
| Node version mismatch or unknown option | Your shell is using another installation. Select the latest Node 22 patch, reopen the terminal and check `node -v` before `npm ci`. |
| `npm ci` fails | Check that you are in the folder with both npm manifests. Verify registry access with `npm ping`. For lockfile mismatch, use matching files from the same fork revision. |
| `EADDRINUSE` on port 8080 | Stop the previous server with Ctrl+C before testing. For a separate manual session use `PORT=8081 npm run start:blue` and monitor `http://localhost:8081/api/report` with `--url`. |

</details>

<details>
<summary>GitHub Actions, OIDC login and Azure permissions</summary>

| Symptom | Likely cause and fix |
| --- | --- |
| Actions disabled | Fork workflows may need approval. Open **Actions** to enable them and check repository or organization policy. |
| No **Run workflow** | Select the individual workflow in your own fork. Verify write access, an enabled workflow and `workflow_dispatch` on the default branch. |
| Login missing a required input | An identifier is absent or misnamed. Compare the entire secret name including its suffix with both YAML files. Re-enter the corresponding ID under repository Actions secrets. |
| Login reports no matching federated identity | Expand **Login to Azure** and compare the reported subject or assertion subject in the error with the credential, character for character. Check both numeric IDs, branch, issuer and audience. Replace a mismatched credential with an exact subject. Never paste a token into a public tool. |
| Login fails despite a matching subject | Check `id-token: write` in the deploy job, the identity's client ID, tenant and subscription. Wait for a new credential to propagate and rerun. |
| Login succeeds but deployment is forbidden | Check **IAM → Check access** on the parent Web App for Website Contributor assigned to the same managed identity. Allow time for propagation. |
| App or slot cannot be found | Verify the subscription and `app-name` in both files. Use the parent resource name without HTTPS or domain suffix. Create `staging` before running its workflow. After editing YAML, start a new run on `main`. |

</details>

<details>
<summary>Azure startup, dependency installation and release identity</summary>

| Symptom | Likely cause and fix |
| --- | --- |
| Deployment slots unavailable | Check the plan tier, subscription quota and permissions. Select an eligible Standard or higher plan after reviewing cost. |
| New staging slot empty or unhealthy | Cloning settings leaves content empty. Verify its settings, deploy Green and wait for startup. |
| Linux App Service reports `ContainerStartupFailure` or exit code 254 | Open **Monitoring → Log stream** for the affected slot and inspect the first npm error. If needed, enable filesystem application logging under **App Service logs** and restart the lab slot. For `ENOENT`, verify `package.json` at ZIP root and startup command `npm start`. If the manifest is missing, check that the workflow deploys the ZIP from `dist/` directly, then rerun the intended workflow. The exit code alone does not identify the cause. |
| Missing Express or other production dependency | Inspect deployment logs for a skipped or failed install. Set `SCM_DO_BUILD_DURING_DEPLOYMENT=true`, remove conflicting run-from-package settings and redeploy the intended ZIP to the correct slot. |
| Wrong colour or version | Check the hostname, workflow input and `/api/version`. Remove release overrides from both slots. Locally, exported shell variables override preset files. Open a fresh shell and retry. |

</details>

<details>
<summary>Slow swaps, mixed responses and failed probes</summary>

| Symptom | Likely cause and fix |
| --- | --- |
| Swap takes longer than expected | Warm-up may be waiting for startup. Check staging `/health` for HTTP 200, startup logs and the parent app's **Activity log**. Wait for a final status before starting another swap. |
| Blue and Green alternate | Check swap completion, production routing at 100% and staging at 0%. Confirm both hostnames independently after the transition. |
| Monitor times out | Verify the production domain and network with `curl -i "$BASE/api/report"` after setting `BASE` to production. Check startup logs and retry with `--timeout 10` if needed. Record any changed sampling conditions. |
| Health passes but reports fail | Check `/api/version` and the report error. Red intentionally fails. In experiment 3 preserve the monitor and follow experiment 4. For Blue or Green, check fault overrides and logs. |

</details>

## Cleanup and cost management

> [!WARNING]
> Never delete a resource group containing unrelated resources. Stopping the Web App alone can leave [App Service plan charges](https://learn.microsoft.com/azure/app-service/overview-hosting-plans) running.

1. Stop any remaining monitor with **Ctrl+C** and save your results. Stop local servers separately.
2. Open **Azure portal → Resource groups → rg-switchlab-lab**. Verify the subscription. Inspect the Web App and its slots, plan, managed identity and any extra resources. Confirm that no other app uses the plan.
3. If anything is shared or unfamiliar, leave the group intact and ask the owner to identify safe individual removals. Otherwise select **Delete resource group**, review the affected resources, type the exact group name and confirm deletion.
4. Wait for the deletion notification. Refresh **Resource groups** and search **All resources** in the subscription for the lab app, plan and identity. Check any resources created outside the group separately. Review **Cost Management → Cost analysis** later, allowing for reporting delays.
5. In your fork, open **Settings → Secrets and variables → Actions**. Delete only the three repository secrets created for this lab and confirm each removal. If you reused an identity outside the group, remove the lab federated credential from that identity when no longer needed.

**Checkpoint** — No dedicated lab plan remains, no lab probes are running and the fork no longer holds unused deployment settings.

## Key takeaways

- Test the feature that users need alongside infrastructure readiness.
- Keep release metadata with the code so a swap preserves the version you verified.
- Keep the working release available until the new one proves reliable.
- Report what the monitor sampled, including gaps and uncertainty.

## API reference

| GET path | Expected response |
| --- | --- |
| `/` | HTTP 200 with the SwitchLab page |
| `/health` | HTTP 200, status `healthy`, release identity, server timestamp and uptime |
| `/api/version` | HTTP 200 with version, environment, platform, Git commit, build, timestamp and uptime |
| `/api/report` | HTTP 200 with a new report or HTTP 500 with code `REPORT_GENERATION_FAILED` in fault mode |

SwitchLab sets `Cache-Control: no-store`, `X-App-Version` and `X-App-Environment` on application responses. Errors generated before a request reaches the app may lack these headers.

## Automated testing

Run `npm test` after `npm ci`. The server suite covers release configuration, headers, endpoints and report failures. The monitor suite uses local HTTP fixtures to exercise changes, outages, timeouts, recovery and shutdown. Both workflows run this command before packaging.

<details>
<summary>Optional ZIP packaging and integration tests</summary>

From a Git clone with Node.js 22, Bash, zip and unzip installed, run:

```bash
bash scripts/package-release.sh blue
bash scripts/package-release.sh green
bash scripts/package-release.sh faulty
unzip -l dist/switchlab-2.0.0.zip
node --test scripts/verify-releases.js
```

Expect `dist/switchlab-1.0.0.zip`, `dist/switchlab-2.0.0.zip` and `dist/switchlab-3.0.0.zip`. Each includes the two npm manifests, server and browser files, and `release.json` at the archive root alongside the manifests. The script records Git HEAD and uses the GitHub run number or a local millisecond timestamp.

Keep ports 18691–18693 free. The verifier extracts each ZIP separately, installs production dependencies with `npm ci --omit=dev`, launches `npm start` and tests all four paths using simulated platform settings. Expect three passing tests. This local check cannot validate a live Azure swap.

</details>

## Further learning

- Microsoft Learn — [Configure App Service](https://learn.microsoft.com/azure/app-service/configure-common), [Health Check](https://learn.microsoft.com/azure/app-service/monitor-instances-health-check) and [slot swap operations](https://learn.microsoft.com/azure/app-service/deploy-staging-slots).
- Microsoft Learn — [Deploy with GitHub Actions](https://learn.microsoft.com/azure/app-service/deploy-github-actions) and [configure managed identity federation](https://learn.microsoft.com/entra/workload-id/workload-identity-federation-create-trust-user-assigned-managed-identity).
- GitHub Docs — [OIDC in Azure](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure), [repository secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) and [manually running workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).

## Author

**Kavindu Umayanga**<br>
Senior Microsoft Student Ambassador<br>
Community Lead @ Microsoft IT Pro Community<br>
Undergraduate at SLIIT

[LinkedIn](https://www.linkedin.com/in/kavindu-umayanga/) · [GitHub](https://github.com/kavinduumayanga)

## License

[MIT License](LICENSE) © 2026 Kavindu Umayanga
