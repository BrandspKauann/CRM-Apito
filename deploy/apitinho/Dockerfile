FROM node:24.11.0-bookworm-slim AS renderer
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o node -g node /run/apito-pdf
COPY v9.html v9-assets.json v9.mjs event-types.mjs event-plan.mjs pdf-worker.mjs ./
USER node
CMD ["node","pdf-worker.mjs"]

FROM renderer AS assistant
USER root
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY services.mjs quote.mjs prices.json ai.mjs turns.mjs knowledge.json batch.mjs worker.mjs ./
COPY knowledge.mjs advisor.mjs references.json ./
COPY event-plan.mjs dialogue.mjs model.mjs manual.mjs atendimento.md conhecimento.md ./
COPY shared/production-models.mjs ./shared/
COPY shared/public/production-pricing.js ./shared/public/
USER node
CMD ["node","worker.mjs"]
