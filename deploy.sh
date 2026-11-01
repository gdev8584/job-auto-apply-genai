#!/bin/bash
# ==============================================================================
# One-Click Deploy Script for Job Copilot to Oracle Cloud VM
# ==============================================================================

set -e

KEY="$HOME/Downloads/ssh-key-2026-09-24 (2).key"
SERVER_IP="161.118.163.216"
REMOTE_USER="ubuntu"
REMOTE_DIR="~/job-auto-api-genai-project"
LOCAL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "🚀 Deploying Job Copilot to Oracle Cloud ($SERVER_IP)..."

# Check if private key exists
if [ ! -f "$KEY" ]; then
    echo "❌ Error: SSH key not found at: $KEY"
    echo "Please verify the path to your .key file."
    exit 1
fi

chmod 600 "$KEY" 2>/dev/null || true

# 1. Upload files via rsync
echo "📦 Uploading project files to $REMOTE_USER@$SERVER_IP:$REMOTE_DIR..."
rsync -avz --progress \
  -e "ssh -i \"$KEY\" -o StrictHostKeyChecking=no" \
  --exclude 'node_modules' \
  --exclude '.git' \
  --exclude '.DS_Store' \
  --exclude 'browser-profile' \
  "$LOCAL_DIR/" \
  "$REMOTE_USER@$SERVER_IP:$REMOTE_DIR/"

# 2. Rebuild and restart Docker container on the server
echo "🐳 Building and starting Docker container on Oracle server..."
ssh -i "$KEY" -o StrictHostKeyChecking=no "$REMOTE_USER@$SERVER_IP" "cd $REMOTE_DIR && docker compose build --no-cache app && docker compose up -d --force-recreate app"

echo ""
echo "=============================================================================="
echo "🎉 DEPLOYMENT SUCCESSFUL!"
echo "Job Copilot Hub is running at: http://$SERVER_IP:3000"
echo "=============================================================================="

