# 🚀 Oracle Cloud & GoDaddy Production Deployment Guide

Complete step-by-step instructions to deploy **Job Copilot Hub v1** on an **Oracle Cloud VM** with **Nginx Reverse Proxy**, **GoDaddy Custom Domain**, **Free SSL (HTTPS)**, and **PM2 Process Manager**.

```mermaid
flowchart LR
    UserPhone[📱 Mobile Phone / Laptop] -->|HTTPS :443| GoDaddy[🌐 GoDaddy DNS Domain\ne.g. yourdomain.com]
    GoDaddy -->|A Record| OracleVM[☁️ Oracle Cloud VM\nPublic IP]
    
    subgraph VM [Oracle Cloud Server]
        OracleFirewall[VCN Security List & iptables\nPorts 80 & 443] --> Nginx[Nginx Reverse Proxy\n+ Let's Encrypt SSL]
        Nginx -->|Proxy Pass :3000| PM2[PM2 Process Manager\njob-copilot]
        PM2 --> App[Node.js Production Server\ndist/server.js]
        App --> DB[(SQLite Database\ndata/job_applications.db)]
        App --> Playwright[Headless Playwright & Gemini AI]
    end
```

---

## Part 1: Oracle Cloud Virtual Cloud Network (VCN) Firewall

Oracle Cloud blocks incoming web traffic on ports 80 and 443 by default at the cloud network level. You must open them first.

1. Log in to [Oracle Cloud Console](https://cloud.oracle.com/).
2. Navigate to **Networking** → **Virtual Cloud Networks (VCN)**.
3. Click your instance's VCN → Click **Security Lists** → Click **Default Security List for...**.
4. Under **Ingress Rules**, click **Add Ingress Rules**:
   - **Source Type**: CIDR
   - **Source CIDR**: `0.0.0.0/0`
   - **IP Protocol**: `TCP`
   - **Destination Port Range**: `80,443,3000`
   - **Description**: `HTTP, HTTPS, and App Port`
5. Click **Add Ingress Rules**.

> [!TIP]
> **Static IP Recommendation**: In Oracle Cloud Console, go to **Compute** → **Instances** → click your VM → **Attached VNICs** → click primary VNIC → **IPv4 Addresses** → click the three dots next to your Public IP → choose **Edit** and set it to **Reserved Public IP**. This ensures your IP never changes on VM reboot.

---

## Part 2: GoDaddy DNS Configuration

Point your GoDaddy domain or subdomain to your Oracle VM's Public IP.

1. Log in to your [GoDaddy Account](https://dcc.godaddy.com/manage/).
2. Under **Domains**, click **Manage** on your domain.
3. Select the **DNS** tab (or **Manage DNS**).
4. Add or update the following DNS records:

### Option A: Use your main domain (e.g. `example.com`)
| Type | Name | Value | TTL |
| :--- | :--- | :--- | :--- |
| **A** | `@` | `<YOUR_ORACLE_PUBLIC_IP>` | 1/2 Hour (600s) |
| **CNAME** | `www` | `@` | 1/2 Hour (600s) |

### Option B: Use a dedicated subdomain (e.g. `copilot.example.com` or `jobs.example.com`)
| Type | Name | Value | TTL |
| :--- | :--- | :--- | :--- |
| **A** | `copilot` | `<YOUR_ORACLE_PUBLIC_IP>` | 1/2 Hour (600s) |

> [!NOTE]
> DNS propagation typically takes **5 to 15 minutes**. You can verify propagation on your computer terminal with:
> ```bash
> nslookup yourdomain.com
> # or
> ping yourdomain.com
> ```

---

## Part 3: Upload & Deploy Project to Your Oracle Server

You can upload your files **directly from your Mac/PC to Oracle Cloud** without needing GitHub:

### Method 1: Using the Direct Upload Script (Easiest)
From your local project folder in terminal, run:
```bash
./scripts/upload-to-oracle.sh /path/to/private-key <YOUR_ORACLE_PUBLIC_IP>
```
*(Example: `./scripts/upload-to-oracle.sh ~/.ssh/id_rsa 129.154.42.100`)*

---

### Method 2: Direct 1-Line `rsync` Command
If you prefer running standard `rsync` directly:
```bash
rsync -avz --progress \
  --exclude='node_modules' \
  --exclude='.git' \
  --exclude='browser-profile' \
  -e "ssh -i /path/to/private-key" \
  ./ ubuntu@<YOUR_ORACLE_PUBLIC_IP>:~/job-copilot/
```

---

### Method 3: Direct 1-Line `tar` over `ssh` (Works Everywhere)
```bash
tar --exclude='node_modules' --exclude='.git' --exclude='browser-profile' -czf - . | \
  ssh -i /path/to/private-key ubuntu@<YOUR_ORACLE_PUBLIC_IP> "mkdir -p ~/job-copilot && tar -xzf - -C ~/job-copilot"
```

---

### After Upload: Connect & Run 1-Click Deployment
Once files are uploaded:

1. **SSH into your Oracle VM**:
   ```bash
   ssh -i /path/to/private-key ubuntu@<YOUR_ORACLE_PUBLIC_IP>
   # (If using Oracle Linux, replace 'ubuntu' with 'opc')
   ```

2. **Navigate to project directory**:
   ```bash
   cd ~/job-copilot
   ```

3. **Verify `.env` has your Gemini API Key**:
   ```bash
   cat .env
   # If not present:
   # cp .env.example .env && nano .env
   ```

4. **Run the 1-Click Production Setup**:
   ```bash
   chmod +x scripts/deploy-oracle.sh
   ./scripts/deploy-oracle.sh
   ```
This script automatically:
- Installs Node.js v22 LTS & NPM
- Installs Nginx, Git, Certbot, and PM2
- Installs Playwright system browser dependencies (`chromium`)
- Compiles TypeScript to `dist/`
- Configures local VM firewall rules (`iptables` for ports 80 & 443)
- Launches the application under PM2 background supervision

---

## Part 4: Nginx Reverse Proxy Setup

Now configure Nginx to route domain traffic (`http://yourdomain.com`) to the internal app port `3000`.

### 1. Copy the Nginx Config
```bash
sudo cp nginx/job-copilot.conf /etc/nginx/sites-available/job-copilot
```

### 2. Edit with your actual Domain Name
```bash
sudo nano /etc/nginx/sites-available/job-copilot
```
Change line 10:
```nginx
server_name yourdomain.com www.yourdomain.com;
```
*(Or `server_name copilot.yourdomain.com;` if using a subdomain).*

### 3. Enable the Site and Test Configuration
```bash
# Enable site
sudo ln -sf /etc/nginx/sites-available/job-copilot /etc/nginx/sites-enabled/

# Remove default nginx welcome page
sudo rm -f /etc/nginx/sites-enabled/default

# Test Nginx syntax
sudo nginx -t

# Reload Nginx
sudo systemctl reload nginx
```

---

## Part 5: Free SSL Certificate (HTTPS) with Let's Encrypt

Secure your website with free SSL certificates and automatic HTTP $\rightarrow$ HTTPS redirection:

```bash
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```
*(If using a subdomain: `sudo certbot --nginx -d copilot.yourdomain.com`)*

When prompted:
1. Enter your email address for renewal notices.
2. Agree to the Terms of Service.
3. Certbot will automatically issue certificates, update Nginx config, and enable HTTPS!

Test auto-renewal:
```bash
sudo certbot renew --dry-run
```

---

## Part 6: Mobile Setup (Add to Home Screen)

Your AI Job Copilot is now accessible 24/7 on your custom domain via secure HTTPS!

### On iPhone (Safari):
1. Open Safari and go to `https://yourdomain.com`
2. Tap the **Share** button (box with an arrow pointing up at the bottom).
3. Scroll down and tap **"Add to Home Screen"**.
4. Tap **Add**. An app icon will appear on your iPhone home screen!
5. Opening it launches a clean, full-screen native app experience without browser bars.

### On Android (Chrome):
1. Open Chrome and go to `https://yourdomain.com`
2. Tap the **Menu (3 dots)** in the top right.
3. Tap **"Add to Home screen"** (or **"Install app"**).
4. Tap **Add**.

---

## Part 7: Useful Server Commands & Maintenance

### Monitor Background Service:
```bash
# View app status
pm2 status

# View live application logs (AI scoring, search triggers, etc.)
pm2 logs job-copilot

# Restart app after code updates
pm2 restart job-copilot

# View server memory & CPU usage
pm2 monit
```

### Update to Latest Code in the Future:
```bash
cd ~/job-copilot
git pull
npm install
npm run build
pm2 restart job-copilot
```
