FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
# Install express as a runtime dependency
COPY package*.json ./
RUN npm install --omit=dev && npm install express
COPY --from=build /app/dist ./dist
COPY server.js ./
EXPOSE 3000
ENV NODE_ENV=production
CMD ["node", "server.js"]
