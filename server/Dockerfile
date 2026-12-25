# Image de production de l'API. Contexte de build : la racine du dépôt.
#   docker build -f server/Dockerfile -t bse-maplink-api .
# Les dépendances ne sont téléchargées qu'une fois (étape build), avec des
# réessais : une petite connexion (VM de Freebox) coupe parfois en route.
FROM node:22-alpine AS build
WORKDIR /app
RUN npm config set fetch-retries 6 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm install -g npm@11 \
 && npm cache clean --force
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
COPY commander/package.json commander/
RUN --mount=type=cache,target=/root/.npm npm ci --workspace server --workspace packages/shared --include-workspace-root
COPY packages/shared packages/shared
COPY server server
RUN npm run build --workspace packages/shared && npm run build --workspace server
# Ne garder que les dépendances de production, sans rien retélécharger.
RUN npm prune --omit=dev --workspace server --workspace packages/shared --include-workspace-root \
 && mkdir -p server/node_modules packages/shared/node_modules

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/drizzle server/drizzle
COPY --from=build /app/server/node_modules server/node_modules
USER node
EXPOSE 3000
CMD ["node", "server/dist/main.js"]
