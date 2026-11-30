# Deploying the LMS to one server

One small Linux server runs the whole system in Docker (SQL Server Express, the Django
API, nginx with the React app). **Caddy**, in front, serves HTTPS with a certificate it
fetches from Let's Encrypt by itself. The firewall lets in SSH, HTTP and HTTPS only, and
SSH accepts keys only. Backups are taken and verified every night and can be copied off
the server, encrypted.

| Item | Choice | Cost |
|---|---|---|
| Server | Any VPS: **x86**, **4 GB RAM** or more, 40 GB+ disk, Ubuntu 24.04, root SSH. Tremhost KVM 2 (Johannesburg, payable by EcoCash) or Hetzner CX23 | $7–18 a month |
| Address | `<IP-with-dashes>.sslip.io` at first (free), your own domain later | free / ~$10 a year |
| HTTPS | Caddy + Let's Encrypt | free |
| Off-site backups (optional) | Backblaze B2 | cents a month |

SQL Server has no ARM image, so the plan must be **x86**, with at least 4 GB of RAM.

Instead of Caddy, the app can come in through a **Cloudflare Tunnel**, with no port open
but SSH. See *Optional: Cloudflare Tunnel instead of Caddy* below.

## Files

| File | Runs on | What it does |
|---|---|---|
| `docker-compose.prod.yml` | server | Production overrides: Express edition, Caddy (or the tunnel), strict health check, log caps |
| `deploy/server-setup.sh` | server, once, as root | Updates, automatic security patches, `deploy` user, SSH keys only, fail2ban, firewall, Docker, swap, timezone, cron |
| `deploy/init-env.sh` | server, once | Writes `/opt/lms/shared/.env` with secrets generated on the server |
| `deploy/github-release.sh` | server | Fetches a branch, tag or commit from GitHub as a new release, runs `release.sh`. The usual way |
| `deploy/push.sh` | your PC (Git Bash) | Packs the working copy instead, uncommitted changes included, and does the same. For trying something out |
| `deploy/release.sh` | server | Backs up the database, builds, starts, checks health, switches `current`, keeps 5 releases |
| `deploy/nightly.sh` | server, cron 22:00 | The batch and verified backup, then an encrypted off-site copy, then a health ping |

On the server:

```
/opt/lms/current   -> releases/<stamp>        the live code
/opt/lms/releases/                            the last 5 releases, for rollback
/opt/lms/shared/.env                          all settings and secrets (mode 600)
/opt/lms/shared/rclone/rclone.conf            off-site storage credentials
/opt/lms/logs/nightly.log
Docker volumes lms_sqldata, lms_media, lms_backups, lms_caddy_data   the data; untouched by releases
```

## First deployment

### 1. An SSH key on your PC

```bash
ssh-keygen -t ed25519
```

Give it a passphrase. Anyone holding this key controls the server.

### 2. The server (in the browser)

Order a VPS as described above, with **Ubuntu 24.04**. If the order form or control panel
takes an SSH key, paste the contents of `~/.ssh/id_ed25519.pub` there. If it only emails
a root password, add the key once with that password:

```powershell
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh root@SERVER_IP "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
```

If the provider has its own firewall in its control panel, allow TCP 22, 80 and 443, and
UDP 443. The UDP port carries HTTP/3, which Caddy offers to every browser: closed, the site
still works on a PC but can fail to load on an iPhone.

### 3. Harden it

```bash
ssh root@SERVER_IP 'bash -s' < deploy/server-setup.sh
```

From here on, sign in as `deploy@SERVER_IP`. Root and passwords are refused, so the
emailed root password no longer works.

### 4. Upload, configure, start

The address: with no domain yet, use the IP with dashes plus `.sslip.io`, which always
points at that IP (`102.1.2.3` becomes `102-1-2-3.sslip.io`). With a domain, first add an
**A record** for, say, `lms.yourdomain.com` pointing at the server's IP, at your domain
registrar.

Push to GitHub first: the server deploys what is there, not what is on your PC.

```bash
ssh deploy@SERVER_IP 'bash -s' -- main < deploy/github-release.sh   # fetches; prints the next two lines
ssh deploy@SERVER_IP
/opt/lms/releases/<stamp>/deploy/init-env.sh 102-1-2-3.sslip.io 0780062362
/opt/lms/releases/<stamp>/deploy/release.sh                # first start: several minutes
```

The second argument is the test-mode phone number: every SMS goes there until go-live.
WhatsApp is switched off (`MESSAGE_WHATSAPP_BACKEND=off`), so nothing is sent by WhatsApp
and borrowers who prefer it are sent SMS instead. Then create the first administrator:

```bash
cd /opt/lms/current
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec backend python manage.py createsuperuser
```

Open `https://102-1-2-3.sslip.io` (or your domain), sign in, and **turn on MFA** for
the account.

**Moving to your own domain later:** add the A record, then in `/opt/lms/shared/.env`
set `SITE_ADDRESS`, `ALLOWED_HOSTS` and `CORS_ALLOWED_ORIGINS` (with `https://`) to the
new name, and run `/opt/lms/current/deploy/release.sh`. Caddy fetches the new
certificate by itself.

### 5. Off-site backups (Backblaze B2)

1. B2 > *Create a bucket*: **private**, e.g. `zinmad-lms-backups`. Under *Lifecycle
   settings*, choose "Keep only the last version" or keep 90 days.
2. *Application Keys > Add a new key*, restricted to that bucket, read and write.
3. On the server, run this with your key ID and key, and a long passphrase of your own:

```bash
cd /opt/lms/shared/rclone
R="docker run --rm -v $PWD:/config/rclone rclone/rclone:latest"
$R config create offsite b2 account=KEY_ID key=APPLICATION_KEY hard_delete=false
$R config create offsite-crypt crypt remote=offsite:zinmad-lms-backups/lms \
    password="$($R obscure 'A-LONG-PASSPHRASE-YOU-STORE-IN-A-PASSWORD-MANAGER')"
/opt/lms/current/deploy/nightly.sh --skip-savings-interest    # first copy, now
```

**Write the passphrase down somewhere other than the server.** Without it the
off-site backups cannot be read by anyone, including you.

Until this is set up, the nightly log reports "no off-site copy" as a failure every
night, and the backups exist only on the server itself. If the provider sells a backup
add-on, that is a stopgap.

Optional: create a free check at https://healthchecks.io (daily, 1-hour grace), put its
URL in `HEALTHCHECK_URL` in `/opt/lms/shared/.env`, and you are emailed when a night
fails or does not run.

### Optional: Cloudflare Tunnel instead of Caddy

With your domain on Cloudflare (free plan), the server can have no web ports open at
all. Visitors come in through a tunnel that the server dials out to.

1. **Zero Trust > Networks > Tunnels > Create a tunnel > Cloudflared**, name it `lms`,
   and copy the token (the long string after `--token`).
2. **Public hostname**: e.g. `lms` on your domain, service type **HTTP**, URL
   **`frontend:80`**.
3. In `/opt/lms/shared/.env`: `COMPOSE_PROFILES=tunnel`, `CLOUDFLARE_TUNNEL_TOKEN=` the
   token, and the three address lines set to the new name. Run `release.sh`.
4. Close the web ports:
   `sudo ufw delete allow 80/tcp && sudo ufw delete allow 443/tcp && sudo ufw delete allow 443/udp`.

Cloudflare Access can then guard `/admin` (Zero Trust > *Access > Applications >
Self-hosted*, path `admin`, policy *Emails* = your staff). Do not guard the whole
site this way: the borrower portal and the payment webhooks must stay reachable.

## Every later release

Push the change to GitHub, then:

```bash
ssh deploy@SERVER_IP /opt/lms/current/deploy/github-release.sh            # newest commit on main
ssh deploy@SERVER_IP /opt/lms/current/deploy/github-release.sh v1.2       # or a branch, tag or commit
```

(`bash deploy/push.sh deploy@SERVER_IP` deploys your PC's working copy instead,
uncommitted changes included. Keep that for trying something out.)

It backs up the database (`/backups/LMS-predeploy-*.bak`), builds, starts, waits for
the health check, and only then points `current` at the new release.

**Rollback** to an earlier release (`ls /opt/lms/releases`):

```bash
ssh deploy@SERVER_IP /opt/lms/releases/<older-stamp>/deploy/release.sh
```

If the newer release ran migrations, the older code must not meet the newer schema.
Stop the app, restore the pre-deploy backup with the restore command below (without
its last line, `dc up -d`), then run the older release's `release.sh` as above. Do
not start the app again from `current`: that is still the newer release, and its
backend would run its migrations on the database you just restored.

**A private GitHub repository.** The server needs read access of its own, a
deploy key that can read this one repository and nothing else:

```bash
ssh deploy@SERVER_IP 'ssh-keygen -t ed25519 -N "" -f ~/.ssh/github_deploy -C lms-server && cat ~/.ssh/github_deploy.pub'
ssh deploy@SERVER_IP 'printf "Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n" >> ~/.ssh/config && ssh-keyscan github.com >> ~/.ssh/known_hosts'
```

Paste the printed line into GitHub: the repository > *Settings > Deploy keys > Add
deploy key*, "Allow write access" **off**. Then add
`LMS_REPO=git@github.com:OWNER/REPO.git` to `/opt/lms/shared/.env`.

## Operations

```bash
cd /opt/lms/current
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml'
dc ps                                   # what is running
dc logs -f --tail 100 backend           # API log
tail -n 50 /opt/lms/logs/nightly.log    # last nights' batch
dc exec backend python manage.py go_live_check
```

**SQL Server from SSMS on your PC**: it listens on the server's loopback only, so go
through SSH: `ssh -L 1433:127.0.0.1:1433 deploy@SERVER_IP`, then connect SSMS to
`localhost,1433` as `sa` (password in `/opt/lms/shared/.env`).

**Restore a backup** (the app stops while it runs). The database is the one
`DB_NAME` names in `/opt/lms/shared/.env` (`LMS` unless you changed it):

```bash
dc stop backend frontend
dc exec sqlserver bash -c '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -b \
  -Q "RESTORE DATABASE [$DB_NAME] FROM DISK = N'"'"'/backups/LMS-YYYYMMDD-HHMMSS.bak'"'"' WITH REPLACE"'
dc up -d          # for a rollback, run the older release's release.sh instead
```

From off-site: `docker run --rm -v lms_backups:/backups -v /opt/lms/shared/rclone:/config/rclone rclone/rclone copy offsite-crypt:lms/LMS-YYYYMMDD-HHMMSS.bak /backups`,
then as above. Practise this once before go-live, and again every few months.

## Go-live checklist

- [ ] `go_live_check` passes.
- [ ] The contact details in Settings are Zinmad's real ones, not the demo values.
- [ ] Every staff account has MFA on.
- [ ] One off-site backup has been restored and checked.
- [ ] The client address is right. It is evidence on e-signatures, portal sessions and
      online applications, and what the sign-in limits count by. Sign in to the
      borrower portal from your phone on mobile data, then:
      ```bash
      dc exec backend python manage.py shell -c "from core.models import PortalSession as P; print(list(P.objects.order_by('-id').values_list('ip_address', flat=True)[:3]))"
      ```
      It must show your phone's public IP (compare with https://ifconfig.me on the
      phone), not a `172.x` or Cloudflare address. If not, `NUM_PROXIES` in
      `docker-compose.prod.yml` is wrong.
- [ ] SMS set up for real (`MESSAGE_SMS_BACKEND` and its credentials in `.env`), tried
      in test mode, and only then `MESSAGE_TEST_RECIPIENT` and `MESSAGE_TEST_EMAIL`
      cleared, followed by `release.sh`.
- [ ] Data residency confirmed: hosting borrowers' personal data outside Zimbabwe is
      allowed under the Cyber and Data Protection Act for your licence, or the server is
      moved to a local provider (the same scripts work on any Ubuntu server).
