FROM node:24.11.0-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o node -g node /run/apito-pdf
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY v9.html v9.mjs event-types.mjs pdf-worker.mjs ./
COPY services.mjs quote.mjs prices.json ai.mjs turns.mjs knowledge.json batch.mjs worker.mjs ./
COPY knowledge.mjs advisor.mjs references.json ./
COPY event-plan.mjs ./
COPY shared/production-models.mjs ./shared/
COPY shared/public/production-pricing.js ./shared/public/
USER node
CMD ["node","worker.mjs"]
