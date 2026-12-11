# Image de production de l'API. Contexte de build : la racine du dépôt.
#   docker build -f server/Dockerfile -t bse-maplink-api .
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npx -y npm@11 ci --workspace server --workspace packages/shared --include-workspace-root
COPY packages/shared packages/shared
COPY server server
RUN npm run build --workspace packages/shared && npm run build --workspace server

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/drizzle server/drizzle
COPY web/package.json web/
RUN npx -y npm@11 ci --omit=dev --workspace server --workspace packages/shared --include-workspace-root && npm cache clean --force
USER node
EXPOSE 3000
CMD ["node", "server/dist/main.js"]
