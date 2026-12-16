# CI/CD

Ouch has two GitHub Actions workflows in `.github/workflows/`.

## CI: `ci.yml`

Runs on every push and every pull request.

- Sets up Node 22.
- Runs `npm test` at the repository root. The root `pretest` script runs `node forge/scripts/sync.mjs` first, which copies `engine/` and `data/demo-workspace.json` into `forge/src`. The tests then run with `node --test test/*.test.js`.

CI needs no secrets and runs on forks.

## CD: `deploy.yml`

Runs on every push to `main`. You can also start it by hand from the Actions tab (**deploy → Run workflow**) and pick an environment. It never runs on pull requests.

| Trigger | Forge environment |
| --- | --- |
| Push to `main` | `development` |
| Run workflow (manual) | `development` (default), `staging` or `production` |

It has two jobs:

1. **test**: checks out the repo, sets up Node 22 with the npm cache, and runs `npm test`. If the tests fail, nothing is deployed.
2. **deploy** (runs after **test** passes):
   1. Checks that the `FORGE_EMAIL` and `FORGE_API_TOKEN` secrets are set. If either one is missing, for example on a fork, the job logs a "Forge deploy skipped" notice, skips the remaining steps and ends green.
   2. Sets up Node 22 and runs `npm ci` and `npm run build` in `forge/`. The build syncs the engine and bundles the issue panel, the demo data page and the agent activity page with esbuild.
   3. Installs the Forge CLI, pinned to `@forge/cli@14.2.0`. Forge CLI 15 and later need Node `>=22.23.4`, and the Node 22 version on the runner may be older. Version 14.2.0 works on Node `>=20.18.1`, so the pin keeps deploys reproducible.
   4. Turns off Forge CLI usage analytics with `forge settings set usage-analytics false`.
   5. Runs `forge deploy --environment <env> --non-interactive` in `forge/`. The CLI logs in with the `FORGE_EMAIL` and `FORGE_API_TOKEN` environment variables.

Safeguards:

- `permissions: contents: read`. The workflow token can only read the repo.
- One deploy at a time per Forge environment (concurrency group `forge-deploy-<env>`). A newer run waits for the current deploy to finish and does not cancel it.
- Actions are pinned to major versions (`actions/checkout@v4`, `actions/setup-node@v4`).
- Secrets are passed only to the steps that need them and are never echoed. GitHub masks them in logs.

`forge deploy` uploads the code to an environment that already exists. It does not install the app on a site. Run `forge install` once by hand for each site and environment.

## Setting up the deploy secrets (repository owner)

The deploy job needs two repository secrets.

| Secret | Value |
| --- | --- |
| `FORGE_EMAIL` | Email address of the Atlassian account that owns the Forge app |
| `FORGE_API_TOKEN` | An Atlassian API token for that account |

### 1. Create an Atlassian API token

1. Sign in to <https://id.atlassian.com/manage/api-tokens> with the account that owns the app.
2. Click **Create API token**, give it a label (for example `ouch-github-actions`) and an expiry date, then click **Create**.
3. Copy the token. Atlassian shows it only once.

### 2. Add the secrets in GitHub

1. On GitHub, open the repository and go to **Settings → Secrets and variables → Actions**.
2. Click **New repository secret**. Set **Name** to `FORGE_EMAIL`, set **Secret** to the account email, then click **Add secret**.
3. Click **New repository secret** again. Set **Name** to `FORGE_API_TOKEN`, set **Secret** to the token from step 1, then click **Add secret**.

### Alternative: the GitHub CLI

Run these from inside a clone of the repo. With no `--body`, `gh` asks for the value at a hidden prompt, so it does not end up in your shell history:

```sh
gh secret set FORGE_EMAIL --repo Gary029/ouch
gh secret set FORGE_API_TOKEN --repo Gary029/ouch
gh secret list --repo Gary029/ouch   # shows names and dates, never values
```

### 3. Check that it works

Go to **Actions → deploy → Run workflow**, choose `development` and start it. The **Deploy to Forge** step should finish green. If the secrets are missing, the run shows the "Forge deploy skipped" notice instead.

## Handling the token

- Never commit the token or put it in `.env` files that are tracked. `.env` is already in `.gitignore`.
- Give the token an expiry date and replace it before it expires: create a new token, run `gh secret set FORGE_API_TOKEN` again, then revoke the old token at id.atlassian.com.
- If the token leaks, revoke it at <https://id.atlassian.com/manage/api-tokens> right away, then set a new one.
- Optional: to require approval before production deploys, create a `production` environment under **Settings → Environments**, add required reviewers, and add `environment: production` to the deploy job.

## When a deploy fails or seems not to apply

- If the deploy step fails with "Approval required, fixable with `forge deploy --approve <ruleName..>`", Forge's pre-deploy lint found a change that needs a person to approve it (for example new scopes making a major version). CI never approves these. Review the rule, then deploy once from your machine with `forge deploy -e <env> --approve <rule>`; later CI deploys work again.
- If a change adds scopes or egress, Forge makes a new major version. Installed sites stay on the old version until you run `forge install --upgrade -e <env>` for each site.
- A manual "Run workflow" with missing secrets fails with "Forge deploy not possible"; a push without secrets (for example on a fork) skips the deploy and ends green.
- Dependencies are installed with `npm ci --ignore-scripts`, so no third-party install script runs next to the deploy token. Checkouts use `persist-credentials: false`.
- Use a plain **Create API token** (not "Create API token with scopes"); scoped tokens do not work for Forge CLI login.