FROM node:22-slim

WORKDIR /app/jackyun-web

# Copy pre-built JackYun Web bundle (run `npm run build:web` first or extract jackyun-web-*.tar.gz)
COPY web/dist/ /app/jackyun-web/

ENV NODE_ENV=production
ENV PORT=45817
ENV HOSTNAME=0.0.0.0
ENV JACKYUN_WEB_MODE=1
ENV JACKYUN_DESKTOP_DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 45817

CMD ["node", "start.cjs"]
