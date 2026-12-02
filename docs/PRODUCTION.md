# Production deployment guide

How a change goes from the `dev` branch to the live portal at **https://project.ssrsys.com**, and how to undo it. First-time server setup (Docker, `.env`, Cloudflare Tunnel, backups cron, ERP single sign-on) is in [DEPLOYMENT.md](DEPLOYMENT.md); this guide assumes that setup is done.

## Production at a glance

| | |
|---|---|
| URL | https://project.ssrsys.com (Cloudflare HTTPS → Cloudflare Tunnel) |
| Server | Internal Ubuntu server `192.168.135.39` |
| Checkout | `/opt/project-monitoring`, on branch `main` |
| Containers | `portal` (image `project-monitoring:latest`, built from `Dockerfile`) and `db` (PostgreSQL 17), started by `compose.yaml` |
| Portal port | `127.0.0.1:3080` on the server only; the tunnel is the only way in |
| Data | Docker volume `project-monitoring_pgdata` |
| Secrets | `/opt/project-monitoring/.env` (mode 600, never committed) |
| Backups | Nightly dump to `/var/backups/project-monitoring/`, kept 14 days |

Production runs exactly what is on `main`. `main` changes only by merging a pull request from `dev` on GitHub. Never push to `main`, and never deploy `dev` or a local branch to the server.

## 1. Before the release (on your machine)

On `dev`, with your changes committed:

```sh
# Frontend
cd frontend
npm test
npm run typecheck
npm run build
npm run traces          # only when frontend/src/domain (workflow rules) changed; needs Node 22.18 or later

# Backend (Go 1.25; without a local Go, use Docker as shown below)
cd ../backend
go vet ./...
go test ./...
```

Without a local Go, run the backend checks in the Go image from the repository root (PowerShell: use the full Windows path, e.g. `D:\code\project-monitoring\backend`):

```sh
docker run --rm -v "$PWD/backend:/src" -w /src golang:1.25-alpine sh -c "go vet ./... && go test ./..."
```

Then:

1. Pull the latest `main` into `dev` if the pull request would conflict: `git fetch origin && git merge origin/main`.
2. Push `dev`: `git push origin dev`.
3. Open the pull request `dev` → `main`: https://github.com/Sunsiyam-Resorts/project-monitoring/compare/main...dev
4. In the description, note anything production needs: new or changed `.env` variables, a workspace data change (see [Rollback](#5-rollback)), or steps users must take after the update.
5. Have it reviewed and merge it on GitHub. Note the merge commit; that is the release.

**Release checklist**

- [ ] Frontend `npm test`, `npm run typecheck` and `npm run build` pass; `npm run traces` was run if the workflow rules changed.
- [ ] Backend `go vet ./...` and `go test ./...` pass.
- [ ] The demo workspace was tried in a browser for the screens that changed.
- [ ] New `.env` variables are listed in `.env.example` and in the pull request.
- [ ] No secrets or real finance records in the diff.
- [ ] The pull request is merged into `main` on GitHub.

Prefer releasing outside business hours: the portal is unavailable for a few seconds while the container is replaced, and anyone mid-form should save first.

## 2. Deploy (on the server)

Sign in to the server and become root (the checkout, `.env` and backups belong to root):

```sh
ssh <your-user>@192.168.135.39
sudo -i
cd /opt/project-monitoring
```

**2.1 Check the starting point.** The checkout must be clean and on `main`:

```sh
git status --short             # must print nothing
git branch --show-current      # must print main
git log --oneline -1           # the version currently live; note it for rollback
docker compose ps              # db and portal both "healthy"
```

If `git status` shows changes, stop and find out who made them; do not discard them blindly.

**2.2 Back up the database.** Take a fresh dump just before the release, named after the version it came from:

```sh
install -d -m 700 /var/backups/project-monitoring
docker compose exec -T db pg_dump -U portal -Fc portal \
  > /var/backups/project-monitoring/pre-release-$(date +%F-%H%M)-$(git rev-parse --short HEAD).dump
ls -lh /var/backups/project-monitoring | tail -3   # the new file must not be empty
```

**2.3 Keep the current image for a quick rollback:**

```sh
docker tag project-monitoring:latest project-monitoring:previous
```

**2.4 Get the release:**

```sh
git fetch origin
git log --oneline HEAD..origin/main    # the commits about to go live
git pull --ff-only origin main
```

`--ff-only` refuses to create a merge on the server. If it fails, the checkout has diverged from GitHub; stop and investigate.

**2.5 Update `.env` if the release needs it.** Compare the template with the live file and add any new variables (never overwrite the existing values):

```sh
diff <(grep -o '^[A-Z_]*=' .env.example | sort) <(grep -o '^[A-Z_]*=' .env | sort)
nano .env
```

Never change `POSTGRES_PASSWORD` as part of a release: it does not change the existing database user. Change `ERP_SSO_SECRET` only together with the ERP's `PROJECT_MONITORING_SSO_SECRET`. A renewed `MICROSOFT_CLIENT_SECRET` can be put in at any time; it takes effect when the portal container is recreated in step 2.6.

The first release with Microsoft sign-in needs `MICROSOFT_TENANT_ID`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` and `PUBLIC_URL` added, the retired `ADMIN_PASSWORD`, `AUTH_ENCRYPTION_KEY`, `RESEND_API_KEY` and `MAIL_FROM` removed, the Entra app registered, and each user's email in User Manager equal to their Microsoft account's email: see [DEPLOYMENT.md](DEPLOYMENT.md#6-update).

**2.6 Build and start:**

```sh
docker compose up -d --build
```

The image is built while the old container keeps serving; the portal container is then replaced, which takes a few seconds. A build that only changes the frontend or backend reuses the cached layers and is quicker than the first build.

**2.7 Wait until healthy:**

```sh
docker compose ps                                          # portal "healthy" (allow up to ~45 s)
docker compose exec portal /app/portal healthcheck         # {"configured":true,"demo":false,"microsoft":true}
docker compose logs --since 5m portal                      # no errors
```

"Healthy", `"configured":true` and `"microsoft":true` only show that the server answers, has a database address and has all Microsoft sign-in variables; the sign-in in section 3 is what proves the database and `.env` values work. If the portal does not become healthy, go to [Rollback](#5-rollback).

**2.8 Tidy up old images** once the release is confirmed (keeps `:previous`):

```sh
docker image prune -f
```

## 3. Verify the release

From your own browser, not the server:

- [ ] https://project.ssrsys.com loads with a valid certificate. Hard-reload (Ctrl+Shift+R) once; the new version appears.
- [ ] Sign in with Microsoft.
- [ ] The dashboard, Projects, Budgets and Requests pages load with the expected records for your companies.
- [ ] The changed screens or workflow behave as intended.
- [ ] From the ERP, the **Project Monitoring** item signs you in (when ERP single sign-on is enabled).
- [ ] The Audit Log shows recent entries, including your sign-in.

For larger releases, repeat the relevant parts of the live acceptance checks in [DEPLOYMENT.md](DEPLOYMENT.md#live-acceptance-checks).

Then tell users the update is live and what changed.

## 4. Hotfix

A hotfix follows the same path, only faster: fix on `dev`, run the checks in section 1, push `dev`, open and merge the pull request into `main`, and deploy as in section 2. Do not edit files on the server or build from an unmerged branch: the next release would silently undo the fix, and production would no longer match `main`.

## 5. Rollback

Roll back when the portal does not become healthy, or a release breaks something users need and a hotfix is not quick.

**5.1 Fast: restart the previous image** (no rebuild, takes seconds):

```sh
cd /opt/project-monitoring
docker tag project-monitoring:latest project-monitoring:failed
docker tag project-monitoring:previous project-monitoring:latest
docker compose up -d --no-build portal
docker compose ps
```

**5.2 Put the checkout back on the previous version** so the server matches what runs (use the commit noted in step 2.1):

```sh
git checkout <previous-commit>      # detached HEAD, on purpose
```

The checkout stays there until the fix is merged into `main`. Then return to the normal flow: `git checkout main && git pull --ff-only origin main` and deploy as in section 2.

**5.3 Data.** All records are kept in one workspace row in PostgreSQL, which the application upgrades in place when it saves a change. If the release changed the shape of that data (the pull request should say so), the previous version may not read records saved after the update. In that case restore the pre-release backup as well; **every change made after the release is lost**, so tell users which period to re-enter:

```sh
docker compose stop portal
docker compose exec -T db pg_restore -U portal -d portal --clean --if-exists \
  < /var/backups/project-monitoring/pre-release-YYYY-MM-DD-HHMM-<commit>.dump
docker compose start portal
docker compose ps
```

If the release did not change the data shape, roll back the code only and keep the data.

Rolling back past the first Microsoft sign-in release is a data change of this kind: each user's password and authenticator data is removed at their first Microsoft sign-in, so those users could not sign in to the previous version without the pre-release backup.

## 6. Day-to-day operations

Run from `/opt/project-monitoring` as root.

| Task | Command |
|---|---|
| Status and health | `docker compose ps` |
| Follow the portal log | `docker compose logs -f portal` |
| Recent database log | `docker compose logs --since 1h db` |
| Restart the portal | `docker compose restart portal` |
| Stop / start everything (data kept) | `docker compose down` / `docker compose up -d` |
| Version running | `git log --oneline -1` |
| Manual backup | as in step 2.2, with a name of your choice |
| Disk use | `df -h /var/lib/docker /var/backups` and `docker system df` |
| Tunnel status | `systemctl status cloudflared` |

Copy backups off the server regularly; a backup on the same disk is lost with it.

## 7. Never do this in production

- `docker compose down -v`, `docker volume rm` or `docker system prune --volumes`: they delete the database.
- Push to `main`, force-push, or deploy anything that is not merged into `main`.
- Edit code on the server, or `git reset --hard` / `git clean` there without knowing what is being discarded.
- Change `POSTGRES_PASSWORD` in `.env` alone.
- Publish the portal port beyond `127.0.0.1`, or add a Cloudflare "Cache Everything" rule for the hostname.
- Use the demo workspace or demo role switching as a sign-in method; it is for testing only and is not secure login.
- Put secrets or real finance records in GitHub, pull requests or chat messages.

## Troubleshooting

| Symptom | Check |
|---|---|
| Build fails | Read the first error in the `docker compose up -d --build` output. The live container keeps running; fix on `dev` and release again. |
| Portal stays "unhealthy" or restarts | `docker compose logs --since 10m portal`. The health check only confirms the server answers; it does not test the database or `.env` values. |
| Healthy, but saving fails | `.env` values are checked when used, not at start-up: look in `docker compose logs portal` for database errors. |
| "Microsoft sign-in is not available right now" | `docker compose logs portal \| grep 'Microsoft sign-in'`. The healthcheck shows `"microsoft":false` when a Microsoft variable or `PUBLIC_URL` is missing. A log line with `invalid_client` or `401` means the client secret has expired or is wrong: create a new secret in the Entra app registration, update `MICROSOFT_CLIENT_SECRET` and run `docker compose up -d`. Otherwise Microsoft could not be reached. |
| A Microsoft error page about the redirect URI | `PUBLIC_URL` + `/api/auth/microsoft/callback` is not registered exactly in the app registration. |
| "Your Microsoft account is not registered for the portal" | No active portal user has that Microsoft account's email or user principal name; correct the email in User Manager. |
| Portal cannot reach the database | `docker compose ps db` must be "healthy"; `docker compose logs db`. |
| https://project.ssrsys.com shows a Cloudflare 502/1033 | The portal is down or the tunnel is: `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3080/` on the server (200 means the portal answers on the port the tunnel uses), then `systemctl status cloudflared`. |
| Users still see the old version | They hard-reload once; check that no Cloudflare cache rule covers the hostname. |
| Saving fails with a same-origin error | The tunnel's HTTP Host Header setting must be empty (see [DEPLOYMENT.md](DEPLOYMENT.md#5-cloudflare-tunnel)). |
| ERP sign-in fails for everyone | `ERP_SSO_SECRET` differs from the ERP's `PROJECT_MONITORING_SSO_SECRET`. |
