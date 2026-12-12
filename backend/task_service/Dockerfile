FROM node:20-alpine AS build

WORKDIR /app
COPY task_service/package*.json ./
RUN npm install
COPY task_service/tsconfig.json ./
COPY task_service/src ./src
COPY shared/nestjs/core ./src/shared
COPY shared/nestjs/typeorm ./src/shared/typeorm
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY task_service/package*.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist

EXPOSE 3002
CMD ["node", "dist/main.js"]
