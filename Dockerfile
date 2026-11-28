# syntax=docker/dockerfile:1

# --- build: TypeScript を dist/ にコンパイルする ---
FROM node:26-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# --- runtime: 本番依存とビルド成果物だけを持つ ---
FROM node:26-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
# 本番依存にインストールスクリプトは不要なため実行しない
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node
# スタックトレースを .ts の行番号で出すため source map を有効にする
CMD ["node", "--enable-source-maps", "dist/main.js"]
