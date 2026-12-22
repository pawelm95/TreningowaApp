FROM node:22-alpine
WORKDIR /app
COPY package.json server.js db.js ./
COPY public ./public
COPY import ./import
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 TRUST_PROXY=1 COOKIE_SECURE=1

EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://localhost:3000/healthz || exit 1
CMD ["node", "server.js"]
