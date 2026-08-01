FROM docker.io/oven/bun:1-alpine
 
RUN apk add --no-cache ffmpeg curl

WORKDIR /app

COPY package.json .
COPY index.ts .

EXPOSE 8000

CMD ["bun", "run", "index.ts"]
