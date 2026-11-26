# Needs services/ai/src/kb/kb.json on the host before build (npm run kb; gitignored, built from internal xlsx).
FROM node:24-slim AS build
WORKDIR /app
COPY . .
RUN test -s services/ai/src/kb/kb.json && npm ci && npm run build -w web
FROM node:24-slim
WORKDIR /app
COPY --from=build --chown=node:node /app /app
ENV NODE_ENV=production PORT=8080 STATIC_DIR=/app/web/dist DB_PATH=/tmp/mca.db
USER node
EXPOSE 8080
# tsx runs the TS source, so routes.ts resolves kb/kb.json and ../../seed/personas.json relative to server/src.
CMD ["node_modules/.bin/tsx", "server/src/index.ts"]
