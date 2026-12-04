# Reproducible runtime equivalent of fly.toml.
# fly.toml does not build this file. It injects shim.js and start.sh into stock
# node:24-slim at deploy time. Do not deploy from this import; live Fly is unchanged.
FROM node:24-slim

WORKDIR /app
COPY shim.js start.sh /app/
RUN mkdir -p /data/glasses

# start.sh sets the same variables again before exec. Listed here so the image
# contract matches the Fly process: public bind, port 18900, writable /data.
ENV HOME=/data \
    REPLY_DIR=/data/glasses \
    SHIM_PORT=18900 \
    SHIM_HOST=0.0.0.0

EXPOSE 18900

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:18900/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["sh", "/app/start.sh"]
