ARG NODE_IMAGE
FROM ${NODE_IMAGE}

ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-proto=throw \
    AZYLGO_RUNTIME_MODE=inference-only \
    AZYLGO_TRAINING_ALLOWED=false

WORKDIR /opt/azylgo/private-ai
RUN mkdir -p /activation /var/lib/azylgo-private-ai /run/azylgo/private-ai \
    && chown -R 10001:10001 /activation /var/lib/azylgo-private-ai /run/azylgo
COPY --chown=10001:10001 package.json ./package.json
COPY --chown=10001:10001 src ./src

USER 10001:10001
EXPOSE 8443
ENTRYPOINT ["node"]
CMD ["src/main.mjs"]
