FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends qpdf ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY packages ./packages
COPY apps/worker ./apps/worker
# The build context may come from a checkout readable only by its owner.
RUN chmod -R a+rX packages apps/worker
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "--import", "tsx", "apps/worker/index.ts"]
