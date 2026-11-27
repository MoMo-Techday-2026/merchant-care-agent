# Generate services/ai/src/kb/kb.json locally before building the images,
# or build a public preview without it: --build-arg KB_MODE=mock (kb.json is removed, never copied).
FROM node:24-slim AS build
WORKDIR /app
ARG KB_MODE
ARG VITE_ADMIN_RESET
COPY . .
RUN if [ "$KB_MODE" = mock ]; then rm -f services/ai/src/kb/kb.json; else test -s services/ai/src/kb/kb.json; fi && npm ci && npm run build -w hub

FROM node:24-slim AS node-base
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/shared ./shared
COPY --from=build --chown=node:node /app/services/http ./services/http
USER node
ENV NODE_ENV=production

FROM node-base AS data
COPY --from=build --chown=node:node /app/services/data ./services/data
ENV PORT=8081 DB_PATH=/tmp/mca-p3.db
EXPOSE 8081
CMD ["node_modules/.bin/tsx", "services/data/src/index.ts"]

FROM node-base AS ai
ARG KB_MODE
ENV KB_MODE=$KB_MODE
COPY --from=build --chown=node:node /app/services/ai ./services/ai
COPY --from=build --chown=node:node /app/seed/personas.json ./seed/personas.json
ENV PORT=8082
EXPOSE 8082
CMD ["node_modules/.bin/tsx", "services/ai/src/index.ts"]

FROM nginx:1.27-alpine AS hub
COPY hub/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/hub/dist /usr/share/nginx/html
ENV PORT=8080
EXPOSE 8080
