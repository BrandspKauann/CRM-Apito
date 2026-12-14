FROM node:24.11.0-bookworm-slim

WORKDIR /app/deploy/whatsapp
COPY deploy/whatsapp/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && install -d -m 0700 -o node -g node /state \
    && install -m 0600 -o node -g node /dev/null /state/.volume

COPY deploy/whatsapp/worker.mjs deploy/whatsapp/inbox.mjs deploy/whatsapp/messages.mjs deploy/whatsapp/auth.mjs deploy/whatsapp/outbound.mjs deploy/whatsapp/audio.mjs deploy/whatsapp/profile-photos.mjs ./
COPY lead-presentation.mjs whatsapp-store.mjs whatsapp-outbox.mjs whatsapp-audio.mjs whatsapp-documents.mjs /app/
ENV NODE_ENV=production
USER node
CMD ["node", "worker.mjs"]
