# Runtime image for Grid Pulse Europe MCP. infra/deploy.ps1 builds it from a staged folder; to build it yourself, run
# `npm run build` first and then `docker build -f infra/Dockerfile .` from the repository root.
# dist/server.mjs is fully bundled, so the image needs no npm install.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3001
COPY package.json ./
COPY dist/ ./dist/
USER node
EXPOSE 3001
CMD ["node", "dist/server.mjs"]
