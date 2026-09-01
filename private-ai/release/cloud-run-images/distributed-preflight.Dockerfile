ARG NODE_IMAGE
FROM ${NODE_IMAGE}

ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-proto=throw

WORKDIR /opt/azylgo/distributed-preflight
COPY --chown=10001:10001 private-ai/release/cloud-run-images/generate-distributed-preflight.mjs ./generate-distributed-preflight.mjs
COPY --chown=10001:10001 private-ai/release/cloud-run-images/image-release-spec.json ./image-release-spec.json

USER 10001:10001
ENTRYPOINT ["node", "/opt/azylgo/distributed-preflight/generate-distributed-preflight.mjs"]
