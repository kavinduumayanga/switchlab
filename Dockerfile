FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src/ ./src/
COPY public/ ./public/

ARG APP_VERSION=1.0.0
ARG APP_ENVIRONMENT=blue
ARG GIT_COMMIT=local
ARG BUILD_NUMBER=local
ARG FAULT_MODE=false
ENV APP_VERSION=${APP_VERSION} \
    APP_ENVIRONMENT=${APP_ENVIRONMENT} \
    GIT_COMMIT=${GIT_COMMIT} \
    BUILD_NUMBER=${BUILD_NUMBER} \
    FAULT_MODE=${FAULT_MODE}

USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/health').then(r => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "src/server.js"]
