# Development toolbox: Node 24 LTS with the project bind-mounted at /app.
# The production image (HTTP transport) is a separate Dockerfile.
FROM node:24-bookworm-slim

WORKDIR /app

# node_modules lives in a named volume (native modules are built for Linux,
# never shared with the host); it must be writable by the unprivileged user.
RUN mkdir -p /app/node_modules && chown -R node:node /app

USER node

CMD ["bash"]
