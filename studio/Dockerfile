# Builds the web app and the API into one image, together with WIQD. Azure Container Registry runs this build, so no Docker
# is needed.
FROM mcr.microsoft.com/azurelinux/base/nodejs:24.23 AS build
WORKDIR /studio
COPY package.json package-lock.json .npmrc ./
COPY packages/core/package.json packages/core/
COPY packages/microsoft/package.json packages/microsoft/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts
COPY packages packages
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build -w @studio/web && npm run build -w @studio/api

# Microsoft's tool for plugins, in exactly the version that the lock file names. Nothing in it runs while it is installed.
FROM mcr.microsoft.com/azurelinux/base/nodejs:24.23 AS wiqd
WORKDIR /wiqd
COPY apps/api/wiqd/package.json apps/api/wiqd/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# No shell, no package manager, not root.
FROM mcr.microsoft.com/azurelinux/distroless/nodejs:24.23-nonroot
WORKDIR /app
ENV NODE_ENV=production WEB_ROOT=/app/web PORT=8080 WIQD_PATH=/app/wiqd/node_modules/@microsoft/wiqd/bin/wiqd.js
COPY --from=wiqd /wiqd/node_modules ./wiqd/node_modules
COPY --from=build /studio/apps/api/dist/server.mjs ./server.mjs
COPY --from=build /studio/apps/web/dist ./web
EXPOSE 8080
ENTRYPOINT ["/usr/bin/node"]
CMD ["/app/server.mjs"]
