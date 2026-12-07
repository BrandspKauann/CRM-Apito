FROM node:24.11.0-bookworm-slim

WORKDIR /app
COPY deploy/automation-flows/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY automation-flow-engine.mjs automation-smtp.mjs automation-email-outbox.mjs automation-whatsapp.mjs commercial-history.mjs whatsapp-outbox.mjs ./
COPY website-lead-notifications.mjs lead-notification-evolution.mjs ./
COPY task-push-delivery.mjs task-push-target.mjs ./
COPY deploy/automation-flows/worker.mjs deploy/automation-flows/lead-notifications-worker.mjs deploy/automation-flows/task-notifications-worker.mjs deploy/automation-flows/
ENV NODE_ENV=production
USER node
CMD ["node", "deploy/automation-flows/worker.mjs"]
