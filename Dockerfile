FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY src/ ./src/
COPY docs/ ./docs/

EXPOSE 8006
CMD ["node", "src/index.js"]
