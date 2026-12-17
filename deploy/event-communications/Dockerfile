FROM node:24-alpine
WORKDIR /app/deploy/event-communications
COPY deploy/event-communications/package.json ./
RUN npm install --omit=dev --ignore-scripts
COPY deploy/event-communications/core.mjs deploy/event-communications/worker.mjs ./
COPY deploy/evolution-commercial/client.mjs /app/deploy/evolution-commercial/client.mjs
USER node
CMD ["node","worker.mjs"]
