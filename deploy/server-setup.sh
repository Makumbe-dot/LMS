#!/bin/bash
# One-time hardening and set-up of a fresh Ubuntu 24.04 server for the LMS. Run
# as root, once, after signing in with an SSH key:
#
#   ssh root@SERVER 'bash -s' < deploy/server-setup.sh
#
# (Re-running later, once root's SSH is off:  ssh deploy@SERVER 'sudo bash -s' < ...)
#
# It is safe to run again. What it does:
#   1. updates the system and turns on automatic security updates;
#   2. creates the "deploy" user with root's SSH keys, which runs everything after;
#   3. SSH: keys only, no passwords, no root sign-in; fail2ban for brute force;
#   4. firewall: nothing inbound but SSH, and HTTP/HTTPS for Caddy;
#   5. installs Docker from Docker's own repository;
#   6. adds 2 GB of swap (SQL Server and a front-end build share 4 GB of RAM);
#   7. sets the clock to Africa/Harare and schedules the nightly batch at 22:00.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }

# Refuse before locking anyone out: SSH passwords are about to be switched off.
if [ ! -s /root/.ssh/authorized_keys ]; then
    echo "/root/.ssh/authorized_keys is empty. Add your SSH key when creating the" >&2
    echo "server (or with ssh-copy-id) before running this." >&2
    exit 1
fi

export DEBIAN_FRONTEND=noninteractive
DEPLOY_USER=deploy

echo "== 1. system updates"
apt-get update -q
apt-get -y -q -o Dpkg::Options::=--force-confold upgrade
apt-get install -y -q ca-certificates curl gnupg ufw fail2ban unattended-upgrades \
    apt-listchanges python3 python3-systemd cron
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
# Security fixes that need a reboot get one, at a quiet hour after the batch.
cat > /etc/apt/apt.conf.d/52lms-reboot <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "03:30";
EOF

echo "== 2. the deploy user"
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
    adduser --disabled-password --gecos "" "$DEPLOY_USER"
fi
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
install -m 600 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /root/.ssh/authorized_keys \
    "/home/$DEPLOY_USER/.ssh/authorized_keys"
# The docker group it joins below is root-equivalent anyway, and with root's SSH
# sign-in off this is how the server is maintained (and this script re-run).
echo "$DEPLOY_USER ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/90-lms-deploy
chmod 440 /etc/sudoers.d/90-lms-deploy
visudo -cq

echo "== 3. SSH and fail2ban"
# sshd keeps the FIRST value it reads and includes these files in name order, so
# a provider's 50-cloud-init.conf saying "PasswordAuthentication yes" would win
# over a file named 99-. Hence 00-, and the provider's line is switched off too.
rm -f /etc/ssh/sshd_config.d/99-lms-hardening.conf
sed -i -E 's/^\s*PasswordAuthentication\s+yes/PasswordAuthentication no/' \
    /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf
cat > /etc/ssh/sshd_config.d/00-lms-hardening.conf <<EOF
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
X11Forwarding no
MaxAuthTries 3
AllowUsers $DEPLOY_USER
EOF
sshd -t
sshd -T | grep -qx 'passwordauthentication no' || { echo "password sign-in still on"; exit 1; }
# Open sessions survive this; new ones get the new rules.
systemctl restart ssh 2>/dev/null || systemctl restart sshd
cat > /etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "== 4. firewall"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
# Caddy: 443 for the app, 80 for Let's Encrypt's check and the redirect to HTTPS.
# (Unused, with nothing listening, when the app comes in through a Cloudflare Tunnel.)
ufw allow 80/tcp
ufw allow 443/tcp
# HTTP/3 (UDP), which Caddy offers to every browser; see docker-compose.prod.yml.
ufw allow 443/udp
ufw --force enable

echo "== 5. Docker"
if ! command -v docker >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" \
        > /etc/apt/sources.list.d/docker.list
    apt-get update -q
    apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
# Container logs are capped per service in docker-compose.prod.yml; this caps
# anything else, and keeps a full disk from taking the database down with it.
if [ ! -f /etc/docker/daemon.json ]; then
    cat > /etc/docker/daemon.json <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
EOF
    systemctl restart docker
fi
systemctl enable --now docker
usermod -aG docker "$DEPLOY_USER"

echo "== 6. swap"
if ! swapon --show | grep -q /swapfile; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
echo 'vm.swappiness=10' > /etc/sysctl.d/99-lms.conf
sysctl -q --system

echo "== 7. clock, directories and the nightly batch"
timedatectl set-timezone Africa/Harare
install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /opt/lms /opt/lms/releases /opt/lms/logs
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" /opt/lms/shared /opt/lms/shared/rclone
CRON_LINE="0 22 * * * /opt/lms/current/deploy/nightly.sh >> /opt/lms/logs/nightly.log 2>&1"
# "|| true": with no crontab yet, -l fails, and under set -e that would end the script.
( { crontab -u "$DEPLOY_USER" -l 2>/dev/null || true; } | { grep -v 'deploy/nightly.sh' || true; } ; echo "$CRON_LINE" ) \
    | crontab -u "$DEPLOY_USER" -
cat > /etc/logrotate.d/lms <<'EOF'
/opt/lms/logs/*.log {
    weekly
    rotate 12
    compress
    missingok
    notifempty
}
EOF

echo
echo "Done. From now on sign in as:  ssh $DEPLOY_USER@$(hostname -I | awk '{print $1}')"
echo "root can no longer sign in over SSH."
