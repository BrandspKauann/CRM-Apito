FROM node:24.11.0-bookworm-slim

WORKDIR /app/deploy/whatsapp
COPY deploy/whatsapp/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY deploy/whatsapp/transcription.mjs deploy/whatsapp/transcription-worker.mjs ./
COPY whatsapp-audio.mjs /app/
ENV NODE_ENV=production
USER node
CMD ["node", "transcription-worker.mjs"]
