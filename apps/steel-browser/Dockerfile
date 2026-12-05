# syntax=docker/dockerfile:1
FROM ghcr.io/steel-dev/steel-browser:latest

# Bake the unpacked MV3 extension alongside Steel's built-in extensions.
# Source follows this repo's layout (apps/steel-browser/extensions/); the
# destination is Steel's own extension directory inside the image.
COPY extensions/steel-custom-ui /app/api/extensions/steel-custom-ui

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    ENABLE_COMMANDS_API=true \
    LOG_STORAGE_ENABLED=true

EXPOSE 3000 9223
