# Production image: the HTTP transport, with the database on a volume.
# The development toolbox is a different image (docker/dev.Dockerfile).

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist

# The only writable place: the SQLite file (fleet state, API tokens, audit log).
RUN mkdir /data && chown node:node /data
VOLUME /data

ENV FLEET_DB_PATH=/data/fleet.db \
    FLEET_HTTP_HOST=0.0.0.0 \
    FLEET_HTTP_PORT=3400
EXPOSE 3400
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3400/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Seeds the fleet on the first start only; later starts keep what is there.
CMD ["sh", "-c", "node dist/store/seed.js --if-empty && exec node dist/transports/http.js"]
