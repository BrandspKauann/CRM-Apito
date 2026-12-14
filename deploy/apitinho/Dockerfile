FROM node:24.11.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY ai.mjs knowledge.json batch.mjs worker.mjs ./
COPY knowledge.mjs ./
USER node
CMD ["node","worker.mjs"]
