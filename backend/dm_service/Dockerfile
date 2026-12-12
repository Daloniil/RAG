FROM node:20-alpine AS build

WORKDIR /app
COPY dm_service/package*.json ./
RUN npm install
COPY dm_service/tsconfig.json ./
COPY dm_service/src ./src
COPY shared/nestjs/core ./src/shared
COPY shared/nestjs/typeorm ./src/shared/typeorm
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY dm_service/package*.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist

EXPOSE 3005
CMD ["node", "dist/main.js"]
