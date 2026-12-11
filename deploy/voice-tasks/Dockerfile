ARG BASE_IMAGE=node:24-bookworm-slim
FROM ${BASE_IMAGE}
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY voice-tasks.mjs voice-task-intent.mjs task-reminders.mjs task-push-target.mjs ./
COPY deploy/voice-tasks/process.mjs deploy/voice-tasks/process.mjs
USER node
CMD ["node","deploy/voice-tasks/process.mjs"]
