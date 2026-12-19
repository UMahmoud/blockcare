# Deploying BlockCare with aaPanel + Cloudflare Tunnel

This guide deploys BlockCare on a Linux VPS managed by **aaPanel** and exposes it securely over HTTPS using **Cloudflare Tunnel (`cloudflared`)**—with **zero open inbound web ports** (no need to expose ports 80, 443, or 3000) and automatic HTTPS required for the offline-first PWA Service Worker.

---

## Architecture Overview

```
Browser (HTTPS / PWA)
   │
   ▼
Cloudflare Edge (Free SSL/TLS + DDoS + DNS)
   │  Outbound encrypted tunnel (no inbound ports needed)
   ▼
cloudflared daemon (on VPS)
   │  http://127.0.0.1:3000 (loopback only)
   ▼
BlockCare Node.js 22 Server (managed by aaPanel Node Project)
   ├── PostgreSQL (127.0.0.1:5432, managed by aaPanel PostgreSQL Manager)
   └── Base Sepolia RPC (outbound HTTPS anchoring via BlockCareLedger.sol)
```

> **Note:** Because `server/index.js` already serves all PWA assets, API routes, security headers, and strict `Cache-Control` headers for `/sw.js`, Cloudflare Tunnel can route directly to `http://127.0.0.1:3000` without needing an Nginx reverse proxy or Let's Encrypt Certbot.

---

## Step 1: Install Prerequisites in aaPanel

1. **Node.js 22+** (required by `package.json`):
   - Open aaPanel → **Website** → **Node Project** → **Node Version Manager**.
   - Install **Node.js v22.x (LTS)**.
   - Note the binary path (usually `/www/server/nodejs/v22.x.x/bin/`).

2. **PostgreSQL**:
   - Open aaPanel → **App Store** → search **PostgreSQL Manager** → install (PostgreSQL 15+ recommended).
   - Open **PostgreSQL Manager** → **Add Database**:
     - **Database name:** `blockcare`
     - **Username:** `blockcare`
     - **Password:** generate a strong password (avoid `@`, `#`, `/`, `?`, `%` or URL-encode them in `DATABASE_URL`)
     - **Access permission:** `Localhost` (`127.0.0.1`)

---

## Step 2: Clone BlockCare & Install Dependencies

Open **aaPanel Terminal** (or SSH into your server):

```bash
cd /www/wwwroot
git clone -b stable https://github.com/UMahmoud/blockcare.git
cd /www/wwwroot/blockcare

# Use aaPanel's Node 22 PATH (replace v22.x.x with your installed version)
export PATH=/www/server/nodejs/v22.x.x/bin:$PATH
node -v   # confirm v22+

# Install production dependencies (pg, ethers). Use `npm install` if compiling contracts on the server.
npm install --omit=dev
```

---

## Step 3: Create Production `.env`

```bash
cd /www/wwwroot/blockcare
cp .env.example .env
chmod 600 .env
```

Generate a fresh 32-byte AES-256-GCM encryption key:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Edit `/www/wwwroot/blockcare/.env` (via `nano .env` or aaPanel **Files** editor):

```env
PORT=3000
HOST=127.0.0.1

# Paste the 64-char hex key generated above (BACK THIS UP OFFLINE!)
BLOCKCARE_MASTER_KEY=<YOUR_64_CHAR_HEX_KEY>

# aaPanel PostgreSQL credentials from Step 1
DATABASE_URL=postgresql://blockcare:<YOUR_DB_PASSWORD>@127.0.0.1:5432/blockcare

# Base Sepolia Testnet Anchoring (BlockCareLedger.sol)
LEDGER_NETWORK=base-sepolia
LEDGER_RPC_URL=https://sepolia.base.org
LEDGER_CHAIN_ID=84532
LEDGER_PRIVATE_KEY=<YOUR_RELAYER_PRIVATE_KEY>
LEDGER_CONTRACT_ADDRESS=0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b
LEDGER_EXPLORER_URL=https://sepolia.basescan.org
```

> **Security Notes:**
> - Keeping `HOST=127.0.0.1` ensures port `3000` is unreachable from the public internet—only `cloudflared` on the same machine can reach it.
> - To reuse the existing live Base Sepolia contract (`0x3Aa8E60F315595BeffE9D00C2151CED8A07c0D6b`), copy `LEDGER_PRIVATE_KEY` securely from your local `.env`. To deploy a fresh contract instead, run `npm install`, `npm run wallet:new`, fund the wallet with Base Sepolia ETH, then run `npm run contract:compile && npm run contract:deploy`.
> - **Back up `BLOCKCARE_MASTER_KEY` offline.** If lost, encrypted FHIR records in PostgreSQL cannot be decrypted.

---

## Step 4: Initialize PostgreSQL & Set Ownership

```bash
cd /www/wwwroot/blockcare
export PATH=/www/server/nodejs/v22.x.x/bin:$PATH

# Create schema & seed NW Nigeria clinics/sample data
npm run db:init

# Ensure aaPanel's `www` user owns the project and `.data` directory
chown -R www:www /www/wwwroot/blockcare
chmod 600 /www/wwwroot/blockcare/.env
```

Confirm output prints:
```
Database initialized (postgresql)
  ...
  Ledger     : ... blocks (valid=true)
```

---

## Step 5: Run 24/7 with aaPanel Node Project Manager

1. In aaPanel, go to **Website** → **Node Project** → **Add Node Project**.
2. Fill in:
   - **Project path:** `/www/wwwroot/blockcare`
   - **Project name:** `blockcare`
   - **Run opt:** `start` *(or Custom command: `node server/index.js`)*
   - **Project port:** `3000`
   - **Run user:** `www`
   - **Node version:** `v22.x.x`
   - **Domain:** leave blank *(Cloudflare Tunnel handles your domain + SSL)*
   - **Boot startup:** enabled
3. Click **Submit** and verify the status turns **Running**.

Test locally in aaPanel Terminal:

```bash
curl -s http://127.0.0.1:3000/api/health
# Expected: {"status":"ok",...,"storageEngine":"postgresql",...,"valid":true,...}

curl -I http://127.0.0.1:3000/.env
# Expected: HTTP/1.1 403 Forbidden
```

---

## Step 6: Connect Cloudflare Tunnel (`cloudflared`)

> **Already running a Cloudflare Tunnel on this server (e.g. for another PHP site)?**
> **Do NOT reinstall `cloudflared` or create a second tunnel.** One tunnel can serve many apps simultaneously:
> - **Dashboard-managed tunnel:** Open your existing tunnel in [Cloudflare Zero Trust](https://one.dash.cloudflare.com) → **Networks → Tunnels → `<your-tunnel>` → Public Hostname → Add a public hostname**, set **Type:** `HTTP` and **URL:** `127.0.0.1:3000`, and save (no restart needed).
> - **Config-file tunnel (`/etc/cloudflared/config.yml`):** Add a new `ingress` entry *above* `service: http_status:404`:
>   ```yaml
>   - hostname: blockcare.yourdomain.com
>     service: http://127.0.0.1:3000
>   ```
>   Then run `cloudflared tunnel route dns <TUNNEL_NAME> blockcare.yourdomain.com` and `sudo systemctl restart cloudflared`.

If this is your **first** tunnel on the server:

1. Make sure your domain's nameservers are managed by **Cloudflare**.
2. Open [Cloudflare Zero Trust Dashboard](https://one.dash.cloudflare.com) → **Networks** → **Tunnels** → **Create a tunnel**.
3. Select **Cloudflared**, name it `blockcare-prod`, and click **Save tunnel**.
4. Choose your server OS (**Debian / Ubuntu** or **RedHat / CentOS**) and run the displayed `cloudflared` install + service command on your VPS via SSH/aaPanel Terminal:
   ```bash
   sudo cloudflared service install <YOUR_TUNNEL_TOKEN>
   sudo systemctl enable --now cloudflared
   sudo systemctl status cloudflared
   ```
5. Confirm the connector appears as **HEALTHY** in the Cloudflare dashboard, then click **Next**.
6. Under **Public Hostname**, configure:
   - **Subdomain:** e.g. `app` *(or leave empty for root domain `yourdomain.com`)*
   - **Domain:** select your domain
   - **Service Type:** `HTTP`
   - **URL:** `127.0.0.1:3000`
7. Click **Save tunnel**. Cloudflare automatically creates the proxied DNS CNAME record.

---

## Step 7: Recommended Cloudflare Settings for BlockCare PWA

In the standard [Cloudflare Dashboard](https://dash.cloudflare.com) for your domain:

1. **SSL/TLS → Edge Certificates:**
   - Enable **Always Use HTTPS** (required for PWA Service Worker & installability).
   - Enable **Automatic HTTPS Rewrites**.
2. **Caching → Cache Rules** (prevents stale Service Worker or API caching):
   - Create a rule matching `(http.request.uri.path eq "/sw.js") or (starts_with(http.request.uri.path, "/api/"))`
   - Set Cache eligibility to **Bypass cache**.
3. **Firewall (aaPanel Security):**
   - You do **not** need to open port `3000` in aaPanel **Security / Firewall**—keep it closed externally.

---

## Step 8: Post-Deployment Verification & Backups

1. Visit `https://your-domain.com/api/health` — verify `status: "ok"`, `storageEngine: "postgresql"`, and `ledger.valid: true`.
2. Visit `https://your-domain.com/.env` — verify it returns **403 Forbidden**.
3. Open `https://your-domain.com` in Chrome/Edge → **DevTools → Application → Service Workers** → confirm `sw.js` is activated and the PWA **Install** icon appears in the address bar.
4. Click **Simulate Offline** in the navbar, test an action, go back online, and confirm auto-sync + Base Sepolia tx anchoring in **Audit & Consent**.
5. **Backups (aaPanel → Cron):**
   - Schedule a daily **PostgreSQL database backup** to off-server storage.
   - Securely store offline copies of `/www/wwwroot/blockcare/.env` (`BLOCKCARE_MASTER_KEY`, `LEDGER_PRIVATE_KEY`) and `/www/wwwroot/blockcare/.data/ledger-ed25519.pem`.

---

## Updating BlockCare Later

```bash
cd /www/wwwroot/blockcare
git pull origin stable
export PATH=/www/server/nodejs/v22.x.x/bin:$PATH
npm install --omit=dev
chown -R www:www /www/wwwroot/blockcare
```
Then click **Restart** on the `blockcare` project in aaPanel **Website → Node Project**.
