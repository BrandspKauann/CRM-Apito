FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY deploy/apitinho/package.json deploy/apitinho/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY lead-presentation.mjs whatsapp-store.mjs whatsapp-audio.mjs whatsapp-documents.mjs whatsapp-outbox.mjs ./
COPY deploy/whatsapp/profile-photos.mjs ./deploy/whatsapp/
COPY deploy/evolution-commercial/*.mjs ./deploy/evolution-commercial/
RUN install -d -m 700 -o node -g node /app/spool
USER node
CMD ["node","deploy/evolution-commercial/worker.mjs"]
