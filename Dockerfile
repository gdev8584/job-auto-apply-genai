FROM mcr.microsoft.com/playwright:v1.50.1-noble

WORKDIR /app

# Install build tools for native addons (better-sqlite3)
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

# Copy package manifests
COPY package*.json tsconfig.json ./

# Install npm dependencies
RUN npm install

# Copy application source and assets
COPY src/ ./src/
COPY public/ ./public/
COPY config/ ./config/
COPY resume.pdf ./

# Build TypeScript to dist/
RUN npm run build

# Default environment variables
ENV PORT=3000
ENV NODE_ENV=production
ENV HEADLESS=true

# Expose web server port
EXPOSE 3000

# Run the compiled production server
CMD ["node", "dist/server.js"]

