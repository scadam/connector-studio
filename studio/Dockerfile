# Builds the web app and the API into one small image. Azure Container Registry runs this build, so no Docker is needed.
FROM mcr.microsoft.com/azurelinux/base/nodejs:24.23 AS build
WORKDIR /studio
COPY package.json package-lock.json .npmrc ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts
COPY packages packages
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build -w @studio/web && npm run build -w @studio/api

# No shell, no package manager, not root.
FROM mcr.microsoft.com/azurelinux/distroless/nodejs:24.23-nonroot
WORKDIR /app
ENV NODE_ENV=production WEB_ROOT=/app/web PORT=8080
COPY --from=build /studio/apps/api/dist/server.mjs ./server.mjs
COPY --from=build /studio/apps/web/dist ./web
EXPOSE 8080
ENTRYPOINT ["/usr/bin/node"]
CMD ["/app/server.mjs"]
