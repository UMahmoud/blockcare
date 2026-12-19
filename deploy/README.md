# Deploying BlockCare to Your VPS + Custom Domain

## 1. Prerequisites on Ubuntu/Debian VPS
```bash
# Install Node.js 22+, PostgreSQL, Nginx, and Certbot
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt update && sudo apt install -y nodejs postgresql nginx certbot python3-certbot-nginx git
```

## 2. Create PostgreSQL User & Database
```bash
sudo -u postgres psql -c "CREATE USER blockcare WITH PASSWORD 'CHANGE_ME_STRONG_PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE blockcare OWNER blockcare;"
```

## 3. Clone & Configure BlockCare
```bash
sudo mkdir -p /opt/blockcare && sudo chown $USER:$USER /opt/blockcare
git clone <YOUR_REPO_URL> /opt/blockcare
cd /opt/blockcare
npm install

cp .env.example .env
# Generate a strong 32-byte AES-256-GCM encryption key:
node -e "console.log('BLOCKCARE_MASTER_KEY=' + require('crypto').randomBytes(32).toString('hex'))" >> .env
# Edit .env to set DATABASE_URL with your strong Postgres password
nano .env
```

## 4. Initialize PostgreSQL Schema & Deploy `BlockCareLedger.sol` to Base Sepolia
```bash
# Apply PostgreSQL schema & seed NW Nigeria clinics
npm run db:init

# Generate a fresh Base Sepolia testnet wallet (saves LEDGER_PRIVATE_KEY to .env)
npm run wallet:new

# Fund the printed wallet address with free Base Sepolia ETH (~0.005 ETH), then deploy:
npm run contract:compile
npm run contract:deploy
```

## 5. Run 24/7 with systemd
```bash
sudo useradd -r -s /bin/false blockcare || true
sudo chown -R blockcare:blockcare /opt/blockcare
sudo cp deploy/blockcare.service /etc/systemd/system/blockcare.service
sudo systemctl daemon-reload
sudo systemctl enable --now blockcare
sudo systemctl status blockcare
```

## 6. Connect Your Domain + Free HTTPS (Required for PWA Service Worker)
1. In your domain registrar's DNS panel, add:
   - `A` record `@` → `<YOUR_VPS_IP>`
   - `A` record `www` → `<YOUR_VPS_IP>`
2. Configure Nginx + Let's Encrypt SSL:
```bash
sudo cp deploy/nginx-blockcare.conf /etc/nginx/sites-available/blockcare
sudo sed -i 's/YOUR_DOMAIN.COM/your-actual-domain.com/g' /etc/nginx/sites-available/blockcare
sudo ln -sf /etc/nginx/sites-available/blockcare /etc/nginx/sites-enabled/blockcare
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your-actual-domain.com -d www.your-actual-domain.com
```

Visit `https://your-actual-domain.com` — your offline-first BlockCare PWA is live with PostgreSQL + Base Sepolia anchoring!
