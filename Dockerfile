# syntax=docker/dockerfile:1
# Build: dependencies from the lockfile only, then the React Router build.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

# Runtime: distroless Node (no shell, no package manager), non-root user.
FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 NODE_USE_ENV_PROXY=1
COPY --from=build --chown=nonroot:nonroot /app/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /app/build ./build
COPY --from=build --chown=nonroot:nonroot /app/server.js /app/package.json ./
COPY --from=build --chown=nonroot:nonroot /app/scripts ./scripts
COPY --from=build --chown=nonroot:nonroot /app/db ./db
COPY --from=build --chown=nonroot:nonroot /app/assets ./assets
USER nonroot
EXPOSE 3000
CMD ["server.js"]
