FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY developer-contract.mjs developer-webhook-transport.mjs developer-webhook-worker.mjs ./
ENV NODE_ENV=production
USER node
CMD ["node","developer-webhook-worker.mjs"]
