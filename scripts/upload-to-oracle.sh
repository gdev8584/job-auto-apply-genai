#!/bin/bash
# ==============================================================================
# Direct Upload Script: Local Machine -> Oracle Cloud VM
# Usage:
#   ./scripts/upload-to-oracle.sh <PATH_TO_PRIVATE_KEY> <ORACLE_PUBLIC_IP> [REMOTE_USER]
# Example:
#   ./scripts/upload-to-oracle.sh ~/.ssh/oracle_key.key 129.154.42.100 ubuntu
# ==============================================================================

set -e

KEY_PATH="$1"
SERVER_IP="$2"
REMOTE_USER="${3:-ubuntu}"
REMOTE_DIR="~/job-copilot"

# Prompt if arguments not supplied
if [ -z "$KEY_PATH" ]; then
    read -p "Enter path to your SSH private key (e.g. ~/.ssh/id_rsa or ~/Downloads/ssh-key.key): " KEY_PATH
fi

# Expand tilde in key path
KEY_PATH="${KEY_PATH/#\~/$HOME}"

if [ ! -f "$KEY_PATH" ]; then
    echo "❌ Error: SSH private key file not found at: $KEY_PATH"
    exit 1
fi

# Ensure correct private key permissions
chmod 600 "$KEY_PATH" 2>/dev/null || true

if [ -z "$SERVER_IP" ]; then
    read -p "Enter your Oracle Cloud Public IP: " SERVER_IP
fi

echo ""
echo "🚀 Uploading Job Copilot to Oracle Cloud ($REMOTE_USER@$SERVER_IP:$REMOTE_DIR)..."
echo "Key: $KEY_PATH"
echo "Excluding: node_modules/, .git/, browser-profile/"
echo ""

# Create remote directory
ssh -i "$KEY_PATH" -o StrictHostKeyChecking=no "$REMOTE_USER@$SERVER_IP" "mkdir -p $REMOTE_DIR"

# Preferred method: rsync with compression and progress
if command -v rsync &> /dev/null; then
    echo "📦 Using rsync for fast incremental upload..."
    rsync -avz --progress \
        --exclude='node_modules' \
        --exclude='.git' \
        --exclude='browser-profile' \
        --exclude='.DS_Store' \
        -e "ssh -i $KEY_PATH -o StrictHostKeyChecking=no" \
        ./ "$REMOTE_USER@$SERVER_IP:$REMOTE_DIR/"
else
    echo "📦 rsync not found locally, streaming via tar over ssh..."
    tar --exclude='node_modules' \
        --exclude='.git' \
        --exclude='browser-profile' \
        --exclude='.DS_Store' \
        -czf - . | ssh -i "$KEY_PATH" -o StrictHostKeyChecking=no "$REMOTE_USER@$SERVER_IP" "tar -xzf - -C $REMOTE_DIR"
fi

echo ""
echo "=============================================================================="
echo "✔ FILES UPLOADED SUCCESSFULLY TO $REMOTE_USER@$SERVER_IP:$REMOTE_DIR"
echo "=============================================================================="
echo ""
echo "Next step: Connect to your Oracle server and deploy:"
echo "  ssh -i $KEY_PATH $REMOTE_USER@$SERVER_IP"
echo "  cd job-copilot"
echo "  ./scripts/deploy-oracle.sh"
echo "=============================================================================="

