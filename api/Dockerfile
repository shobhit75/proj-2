FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY src ./src
ENV NODE_ENV=production
ENV PORT=8001
ENV DATA_DIR=/app/var
RUN mkdir -p /app/var/media
EXPOSE 8001
CMD ["npm","start"]
