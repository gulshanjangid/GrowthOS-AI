FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN --mount=type=secret,id=package_ca \
    --mount=type=tmpfs,target=/app/node_modules \
    --mount=type=tmpfs,target=/tmp/growthos-npm \
    if [ -f /run/secrets/package_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/package_ca; fi; \
    npm ci --no-audit --no-fund --cache /tmp/growthos-npm \
    && npm run build \
    && mkdir -p .next/standalone/.next/static \
    && cp -a .next/static/. .next/standalone/.next/static/ \
    && rm -rf .next/cache

FROM node:24-alpine AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/.next/standalone ./
USER node
EXPOSE 3000
CMD ["node", "server.js"]
