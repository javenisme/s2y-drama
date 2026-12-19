FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
ENV VITE_DISPIKE_HOSTED=1
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg yt-dlp ca-certificates tini gosu && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/scripts/local-h3/weights.mjs /app/scripts/local-h3/fl2va.json ./scripts/local-h3/
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/mcp ./mcp
COPY --from=build /app/skills ./skills
COPY --from=build /app/templates ./templates
COPY --from=build /app/web/dist ./web/dist
COPY LICENSE NOTICE ./
ENV NODE_ENV=production OPENTV_TELEMETRY=0 DO_NOT_TRACK=1 OPENTV_PRISM_ENV=off DRAMA_DATA_DIR=/data PORT=8080
RUN mkdir -p /data && chown -R node:node /app /data
COPY scripts/drama-entrypoint.sh /usr/local/bin/drama-entrypoint
RUN chmod 755 /usr/local/bin/drama-entrypoint
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/drama-entrypoint"]
CMD ["node", "--experimental-strip-types", "server/dispike/hosted.ts"]
