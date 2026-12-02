# Container deployment (https://project.ssrsys.com on 192.168.135.39)

This is the one-time server setup. For releasing updates to production, rollback and day-to-day operations, follow [PRODUCTION.md](PRODUCTION.md).

Use ONLY `Sunsiyam-Resorts/project-monitoring` for the portal. The ERP repository `Sunsiyam-Resorts/rene-next` is changed only for the single sign-on link. Do not import or change another repository.

Users open **https://project.ssrsys.com**. Cloudflare provides HTTPS, and the Cloudflare Tunnel already running on the internal Ubuntu server at 192.168.135.39 (`cloudflared`) forwards requests to the portal at `http://localhost:3080`. `compose.yaml` starts two containers:

- `portal`: built from the repository's `Dockerfile` in three stages: Node.js builds the React frontend (`frontend/`), Go builds the backend (`backend/`), and the final image holds only the Go binary and the built static files (distroless, no shell, runs as an unprivileged user). The binary serves the API and the frontend on port 3000 inside the container, published on the server only as `127.0.0.1:3080`, so the tunnel is the only way in.
- `db`: PostgreSQL 17. Its data lives in the Docker volume `project-monitoring_pgdata`, under `/var/lib/docker/volumes/` on the server. Its port is not published, so only the portal container can reach it.

The server also runs other Docker applications; the ERP already uses port 3000 there, and 3001, 3002 and 18080 are taken as well. This replaces the earlier Vercel and 130.3 deployments.

## 1. Server prerequisites

Docker Engine with the Compose plugin, git and the Cloudflare Tunnel are already installed on 192.168.135.39. On a new server:

```sh
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 git
sudo systemctl enable --now docker
docker compose version
```

Docker's own packages (`docker-ce`, `docker-compose-plugin`, from https://docs.docker.com/engine/install/ubuntu/) work as well. No firewall port needs opening: the portal is reached only through the tunnel.

## 2. Get the code

```sh
sudo git clone https://github.com/Sunsiyam-Resorts/project-monitoring.git /opt/project-monitoring
cd /opt/project-monitoring
```

The server deploys `main`, which records what is released.

## 3. Environment

### Microsoft sign-in (Entra ID app registration)

Users sign in with their Microsoft work account (OpenID Connect against the organisation's Microsoft Entra ID tenant). Register the portal once, as a tenant administrator:

1. Microsoft Entra admin center → **App registrations** → **New registration**. Name it, e.g. `Project Monitoring`.
2. Supported account types: **Accounts in this organizational directory only (single tenant)**.
3. Redirect URI: platform **Web**, `https://project.ssrsys.com/api/auth/microsoft/callback`. For local development also add `http://localhost:3000/api/auth/microsoft/callback` (with `PUBLIC_URL=http://localhost:3000`).
4. On the app's **Overview**, copy the **Application (client) ID** into `MICROSOFT_CLIENT_ID` and the **Directory (tenant) ID** into `MICROSOFT_TENANT_ID`.
5. **Certificates & secrets** → **New client secret**. Copy its **Value** (shown only once) into `MICROSOFT_CLIENT_SECRET` and note its expiry date. When the secret expires, Microsoft sign-in becomes unavailable for everyone: create a new secret and update `.env` before then.
6. **API permissions**: the delegated Microsoft Graph permissions `openid`, `profile` and `email` are needed; the default `User.Read` is fine. No admin consent is needed beyond the default.
7. Optional: in **Enterprise applications** → the portal app → **Properties**, set **Assignment required** to Yes and assign the portal users under **Users and groups**, so nobody else can even reach the portal.

Make sure multi-factor authentication is enforced for these users in the tenant (Conditional Access or security defaults): the portal relies on Microsoft for MFA and account recovery. Microsoft sign-in never creates users; an Admin adds each user in User Manager with the email of their Microsoft account.

### `.env`

Create `/opt/project-monitoring/.env` from the template, readable only by root and never committed:

```sh
cd /opt/project-monitoring
sudo install -m 600 .env.example .env
sudo sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
sudo nano .env    # fill in the initial Admin and Microsoft sign-in
```

| Variable | Value |
|---|---|
| POSTGRES_PASSWORD | Database password, used by both containers. Hexadecimal (as generated above) so it is safe inside the connection URL. Set it before the first start; changing it later does not change the existing database user's password. |
| PORTAL_PORT | Local port the tunnel forwards to, default `3080`. If you change it, change the tunnel's service URL too (`sudo ss -ltn` lists the ports in use). |
| ADMIN_USERNAME | Initial administrator username, e.g. abuney |
| ADMIN_EMAIL | Email of the first Admin's Microsoft account (its email address or user principal name) |
| MICROSOFT_TENANT_ID | Directory (tenant) ID of the app registration: a GUID, not a domain name. |
| MICROSOFT_CLIENT_ID | Application (client) ID of the app registration. |
| MICROSOFT_CLIENT_SECRET | Client secret value of the app registration. Renew it before it expires. |
| PUBLIC_URL | The address users open, `https://project.ssrsys.com`. The redirect URI is `PUBLIC_URL` + `/api/auth/microsoft/callback` and must be registered exactly. |
| ERP_SSO_SECRET | Shared ERP single sign-on secret, at least 32 bytes (`openssl rand -base64 32`). Must equal the ERP's `PROJECT_MONITORING_SSO_SECRET`. Empty disables ERP sign-in. |

Unless `MICROSOFT_TENANT_ID`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` and `PUBLIC_URL` are all set, Microsoft sign-in is disabled and only the ERP link can sign anyone in. They are read when the portal starts.

`compose.yaml` sets `DATABASE_URL`, `HOST`, `PORT` and `NODE_ENV=production` (session cookie marked `Secure`) for the portal container itself; values for them in `.env` are ignored there (they are used only when running the backend locally).

Keep all values out of GitHub and chat messages. The application creates its own tables and first Admin if the database is empty. Initial Admin settings remain required by the bootstrap; changing them does not change an existing user. Rotating ERP_SSO_SECRET requires changing it in the ERP at the same time. A new `MICROSOFT_CLIENT_SECRET` takes effect after `sudo docker compose up -d`.

## 4. Start

```sh
cd /opt/project-monitoring
sudo docker compose up -d --build                        # the first build takes a few minutes
sudo docker compose ps                                   # both services "healthy"
sudo docker compose exec portal /app/portal healthcheck  # {"configured":true,"demo":false,"microsoft":true}
sudo docker compose logs -f portal                       # follow the portal log
```

`action=config` answers only the container's own health check; from anywhere else, including the tunnel and `curl` on the server, it returns 404. `"microsoft":false` means the Microsoft sign-in variables are incomplete.

Both containers restart automatically after a crash or a server reboot (`restart: unless-stopped`).

## 5. Cloudflare Tunnel

Add a public hostname to the server's existing tunnel that sends `project.ssrsys.com` to `http://localhost:3080`. `sudo systemctl cat cloudflared` shows how the tunnel is run:

- **Started with `--token`** (managed in the Cloudflare dashboard): Cloudflare One / Zero Trust → Networks → Tunnels → the server's tunnel → Public hostnames → Add: subdomain `project`, domain `ssrsys.com`, service type `HTTP`, URL `localhost:3080`. Cloudflare creates the DNS record.
- **Started with a config file** (usually `/etc/cloudflared/config.yml`): add this rule above the final catch-all rule, then run `cloudflared tunnel route dns <tunnel name> project.ssrsys.com` and `sudo systemctl restart cloudflared`:

  ```yaml
  - hostname: project.ssrsys.com
    service: http://localhost:3080
  ```

Then:

- Leave the tunnel's **HTTP Host Header** setting empty. The API's same-origin check needs requests to keep the `project.ssrsys.com` host, which cloudflared passes on by default.
- If `cloudflared` runs in a container rather than on the server itself, `localhost` there is the container; point the hostname at an address that reaches the server instead.
- Do not add a Cloudflare "Cache Everything" rule for this hostname. The portal sends its own `Cache-Control` headers: `no-cache` for pages and scripts (so a reload after an update gets the new version), one week for fonts and `no-store` for the API.
- ERP sign-in throttling counts attempts per visitor using Cloudflare's `CF-Connecting-IP` header. Keep the portal published only on `127.0.0.1`, so nobody can bypass Cloudflare and send that header themselves.

## 6. Update

```sh
cd /opt/project-monitoring
sudo git pull
sudo docker compose up -d --build
```

The database volume is kept across rebuilds and restarts. **Never run `docker compose down -v`**: `-v` deletes the volume and with it the database.

The Go version replaced the earlier Node.js server in November 2026 without a data migration: it uses the same tables and stored workspace, so existing records and sessions keep working after the update. The image now builds the React frontend and the Go binary itself, so the first build after that change takes a few minutes.

Microsoft sign-in replaced password and authenticator sign-in in November 2026. To upgrade an existing deployment: register the app (section 3), add `MICROSOFT_TENANT_ID`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` and `PUBLIC_URL` to `.env`, remove the retired `ADMIN_PASSWORD`, `AUTH_ENCRYPTION_KEY`, `RESEND_API_KEY` and `MAIL_FROM`, and make sure each portal user's email in User Manager equals their Microsoft account's email or user principal name. Nothing else needs migrating: each user's Microsoft account is linked at their first sign-in, and the old password and authenticator data is then removed from their record.

## 7. Backups

Nightly database dump on the server, kept 14 days, in `/etc/cron.d/project-monitoring-backup`:

```cron
30 2 * * * root cd /opt/project-monitoring && docker compose exec -T db pg_dump -U portal -Fc portal > /var/backups/project-monitoring/portal-$(date +\%F).dump && find /var/backups/project-monitoring -name 'portal-*.dump' -mtime +14 -delete
```

Create the folder first with `sudo install -d -m 700 /var/backups/project-monitoring`. Copy the dumps to another machine as well; a backup on the same disk is lost with it. Restore into the running database (this replaces its contents):

```sh
sudo docker compose exec -T db pg_restore -U portal -d portal --clean --if-exists < /var/backups/project-monitoring/portal-YYYY-MM-DD.dump
sudo docker compose restart portal
```

## 8. ERP single sign-on

In the ERP (`rene`) environment, set:

- `PROJECT_MONITORING_URL` — `https://project.ssrsys.com`
- `PROJECT_MONITORING_SSO_SECRET` — the same value as the portal's `ERP_SSO_SECRET`

The ERP sidebar's **Project Monitoring** item opens `/api/project-monitoring/launch` in the ERP, which redirects to `<portal>/api/index?action=sso&token=…`. The portal signs in the active portal user with the same email, without the portal's Microsoft sign-in, and records "Signed in via ERP" in the audit. ERP users without a portal account, or with an inactive one, land on the portal login with "ERP sign-in failed". Create portal users with the same email they use in the ERP.

ERP sign-in links carry a 60-second single-use token in the query string; a logged copy cannot be reused.

## First sign-in

Choose **Sign in with Microsoft** and sign in with the Microsoft account whose email is `ADMIN_EMAIL`. The first sign-in links that Microsoft account to the Admin. A sign-in that does not complete returns to the sign-in page with a message:

| Message | Cause |
|---|---|
| Microsoft sign-in is not available right now (`?signin=unavailable`) | The Microsoft variables are incomplete, Microsoft could not be reached, or Microsoft rejected the app itself, usually because the client secret has expired or is wrong (create a new one and update `MICROSOFT_CLIENT_SECRET`). `sudo docker compose logs portal` shows the reason. |
| Microsoft sign-in did not complete (`?signin=failed`) | Cancelled at Microsoft, took longer than 10 minutes, or the response was invalid. The user can try again. |
| Your Microsoft account is not registered for the portal (`?signin=not-registered`) | No active portal user has that Microsoft account's email, or the user is linked to a different Microsoft account. |

Developers can review [DATABASE.md](DATABASE.md) for the storage model and setup, and [database-example.sql](database-example.sql) for the matching schema and read-only inspection examples.

Create companies/projects/budgets/suppliers, then users and their company access. Do not enter real finance records until the live checks below pass.

## Live acceptance checks

- Open https://project.ssrsys.com; confirm the certificate is valid and the session cookie is marked `Secure`.
- Create a test record (confirms the same-origin check succeeds through the tunnel).
- After an update, reload and confirm the new version appears (no stale cached scripts).
- From the ERP, click **Project Monitoring**: you land signed in as the matching user. Reloading the same sign-in link fails (single use). An ERP user without a portal account lands on the login screen.
- Log in as separate actual users in separate browsers. Check company scope and team-specific approvals.
- Attempt to open the same request twice as different users; check lock expiry and Admin unlock.
- Submit two requests concurrently to test order balance protection and unique sequences in PostgreSQL.
- Upload, retrieve and print real test PDFs under the size limit.
- Verify Microsoft sign-in: a registered user is admitted (with the tenant's MFA), a Microsoft account without a portal user and a deactivated user are refused, cancelling at Microsoft returns to the sign-in page, and sign-out and the 5-minute inactivity sign-out work.
- Confirm persistent records after `sudo docker compose down && sudo docker compose up -d` and after a server reboot; test a backup restore.

## Architecture and verification limits

Browser → Cloudflare (HTTPS) → Cloudflare Tunnel on 192.168.135.39 → `portal` container (Go binary from `backend/` serving the API and the React build from `frontend/`) → `db` container (PostgreSQL). The local checks cover the workflow rules in both languages (the Go parity test replays recordings of the TypeScript rules), authentication primitives (Microsoft ID token and ERP token verification), the API against a real PostgreSQL, and DOM interaction, not the production network, the real Microsoft tenant or browser visual layout. The server, Docker, Cloudflare Tunnel and Microsoft Entra app registration must be set up separately; the repository alone does not provision those services.

The database code runs each change in one pgx transaction on a single connection (`BEGIN`, `SELECT ... FOR UPDATE`, update, `COMMIT`): https://pkg.go.dev/github.com/jackc/pgx/v5
