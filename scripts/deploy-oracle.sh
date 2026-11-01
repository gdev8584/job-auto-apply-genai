#!/bin/bash
# ==============================================================================
# Oracle Cloud VM One-Click Production Deployment Script for Job Copilot
# Tested on: Ubuntu 22.04 / 24.04 LTS & Oracle Linux
# ==============================================================================

set -e

echo "🚀 Starting Job Copilot Production Deployment on Oracle Cloud..."

# 1. Update OS Packages
echo "📦 Updating system packages..."
sudo apt-get update -y && sudo apt-get upgrade -y

# 2. Install Node.js v22 (LTS), Build Essentials & Nginx
echo "⚙️ Installing Node.js v22, Nginx, and system utilities..."
sudo apt-get install -y curl git build-essential ufw iptables-persistent netfilter-persistent nginx certbot python3-certbot-nginx

if ! command -v node &> /dev/null || [[ $(node -v | cut -d'.' -f1 | sed 's/v//') -lt 20 ]]; then
    echo "Installing Node.js v22..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
fi

echo "✔ Node.js version: $(node -v)"
echo "✔ NPM version: $(npm -v)"

# 3. Install PM2 Globally
if ! command -v pm2 &> /dev/null; then
    echo "Installing PM2 process manager..."
    sudo npm install -g pm2
fi

# 4. Install Project NPM Dependencies
echo "📦 Installing project dependencies..."
npm install

# 5. Install Playwright Headless Browser Dependencies (Critical for Linux)
echo "🌐 Installing Playwright browser dependencies..."
npx playwright install-deps chromium || true
npx playwright install chromium || true

# 6. Build TypeScript Project
echo "🔨 Compiling TypeScript to production JavaScript (dist/)..."
npm run build

# 7. Open Firewall Ports on Oracle VM (80, 443, 3000)
echo "🛡️ Configuring Oracle VM local firewall for Ports 80 and 443..."
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT || true
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT || true
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 3000 -j ACCEPT || true
sudo netfilter-persistent save || true

# 8. Start / Restart PM2 Process
echo "🚀 Starting app with PM2..."
pm2 delete job-copilot 2>/dev/null || true
pm2 start ecosystem.config.cjs
pm2 save

echo ""
echo "=============================================================================="
echo "🎉 JOB COPILOT IS RUNNING LOCALLY ON PORT 3000!"
echo "=============================================================================="
echo "Next Steps:"
echo "1. Configure your GoDaddy DNS 'A' record pointing to this server's Public IP."
echo "2. Edit /etc/nginx/sites-available/job-copilot with your domain name."
echo "3. Run 'sudo certbot --nginx -d yourdomain.com' for free HTTPS!"
echo "=============================================================================="

