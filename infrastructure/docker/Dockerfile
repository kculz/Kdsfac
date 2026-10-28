FROM node:24.22.2-alpine
WORKDIR /app
RUN npm install --global pnpm@10.28.2
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @kdsfac/api...
USER node
EXPOSE 4000
CMD ["pnpm", "--filter", "@kdsfac/api", "start"]
