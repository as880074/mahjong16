# 單一映像:打包前端,由 Node 伺服器一併供應(API、Socket.IO、靜態檔)。
FROM node:22-slim
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile && pnpm build
ENV PORT=3001
EXPOSE 3001
CMD ["pnpm", "start"]
