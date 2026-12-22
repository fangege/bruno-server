FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM base AS builder
COPY web ./web
COPY build.mjs model.ts variables.ts ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=base /app/node_modules ./node_modules
COPY --from=builder /app/build ./build
COPY package.json *.ts schema.sql ./
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV NODE_ENV=production PORT=3100 BRUNO_KEY_FILE=/app/data/.bruno-key
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1))"]
CMD ["node", "server.ts"]
