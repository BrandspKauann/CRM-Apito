FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY deploy/support-voice/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && install -d -m 0700 -o node -g node /state
COPY whatsapp-audio.mjs ./
COPY deploy/whatsapp/transcription.mjs ./deploy/whatsapp/
COPY deploy/support-voice/evolution.mjs deploy/support-voice/worker.mjs ./deploy/support-voice/
USER node
CMD ["node","deploy/support-voice/worker.mjs"]
