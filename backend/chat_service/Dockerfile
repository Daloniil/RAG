FROM node:20-alpine AS build

WORKDIR /app
COPY chat_service/package*.json ./
RUN npm install
COPY chat_service/tsconfig.json ./
COPY chat_service/src ./src
COPY shared/nestjs/core ./src/shared
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY chat_service/package*.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist

EXPOSE 3001
CMD ["node", "dist/main.js"]
