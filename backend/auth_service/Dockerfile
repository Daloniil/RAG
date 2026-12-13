FROM node:20-alpine AS build

WORKDIR /app
COPY auth_service/package*.json ./
RUN npm install
COPY auth_service/tsconfig.json ./
COPY auth_service/src ./src
COPY shared/nestjs/core ./src/shared
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY auth_service/package*.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist

EXPOSE 3007
CMD ["node", "dist/main.js"]
