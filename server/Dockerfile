FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim AS run
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Printed files (PDF/Excel) use assets/logo.png: replace it with the project's logo.
COPY --from=build /app/assets ./assets
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
