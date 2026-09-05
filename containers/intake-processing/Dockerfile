# The approved build must pass a digest-pinned Debian image and an immutable snapshot timestamp.
ARG BASE_IMAGE
FROM alpine:3.22@sha256:14358309a308569c32bdc37e2e0e9694be33a9d99e68afb0f5ff33cc1f695dce AS truststore
FROM ${BASE_IMAGE}

# Debian slim does not include a CA bundle. Bootstrap it from the pinned
# official trust-store image, retaining TLS verification for every APT fetch.
COPY --from=truststore /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ARG DEBIAN_SNAPSHOT
RUN test -n "${DEBIAN_SNAPSHOT}" \
    && rm -f /etc/apt/sources.list.d/debian.sources \
    && printf '%s\n' \
      "deb [check-valid-until=no] https://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT} bookworm main" \
      "deb [check-valid-until=no] https://snapshot.debian.org/archive/debian-security/${DEBIAN_SNAPSHOT} bookworm-security main" \
      > /etc/apt/sources.list \
    && apt-get -o Acquire::Check-Valid-Until=false update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates \
      clamav \
      libheif-examples \
      libimage-exiftool-perl \
      ocrmypdf \
      poppler-utils \
      python3 \
      qpdf \
      tesseract-ocr \
      tesseract-ocr-amh \
      tesseract-ocr-ara \
      tesseract-ocr-bel \
      tesseract-ocr-eng \
      tesseract-ocr-fas \
      tesseract-ocr-fra \
      tesseract-ocr-pol \
      tesseract-ocr-pus \
      tesseract-ocr-rus \
      tesseract-ocr-script-latn \
      tesseract-ocr-ukr \
      tesseract-ocr-urd \
    && freshclam --stdout \
    && tesseract --list-langs 2>&1 | sort > /tmp/installed-languages \
    && for lang in pol eng ukr rus bel fra ara fas pus urd Latin amh; do \
      grep -qx "${lang}" /tmp/installed-languages; \
    done \
    && rm -rf /var/lib/apt/lists/* /tmp/installed-languages

RUN groupadd --system --gid 10001 processor \
    && useradd --system --uid 10001 --gid processor --home-dir /nonexistent --shell /usr/sbin/nologin processor \
    && install -d -o root -g root -m 0555 /srv/intake-processor \
    && install -d -o processor -g processor -m 0700 /scratch

COPY --chown=root:root --chmod=0444 pipeline.py /srv/intake-processor/pipeline.py
COPY --chown=root:root --chmod=0444 server.py /srv/intake-processor/server.py
COPY --chown=root:root --chmod=0555 entrypoint.sh /srv/intake-processor/entrypoint.sh

ENV HOME=/nonexistent \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TMPDIR=/scratch

USER 10001:10001
WORKDIR /srv/intake-processor
EXPOSE 8080
ENTRYPOINT ["/srv/intake-processor/entrypoint.sh"]
