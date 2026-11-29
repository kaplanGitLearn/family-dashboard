FROM node:22-alpine
WORKDIR /app
COPY . .
ENV PORT=3001 DATA_DIR=/app/data TZ=Asia/Jerusalem
EXPOSE 3001
CMD ["node", "server.js"]
