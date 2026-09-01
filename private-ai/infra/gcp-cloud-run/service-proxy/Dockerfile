ARG NODE_IMAGE
FROM ${NODE_IMAGE}

ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-proto=throw

WORKDIR /opt/azylgo/service-proxy
COPY --chown=10001:10001 server.mjs ./server.mjs

USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["node", "/opt/azylgo/service-proxy/server.mjs"]
