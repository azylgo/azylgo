ARG PYTHON_IMAGE
FROM ${PYTHON_IMAGE} AS wheel-fetch

COPY private-ai/release/cloud-run-images/specialist-runtime.requirements.lock /tmp/requirements.lock
RUN python -m pip download \
    --disable-pip-version-check \
    --find-links=https://download.pytorch.org/whl/cpu/torch/ \
    --only-binary=:all: \
    --require-hashes \
    --dest /wheelhouse \
    --requirement /tmp/requirements.lock

FROM ${PYTHON_IMAGE}

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

COPY --from=wheel-fetch /wheelhouse /wheelhouse
COPY private-ai/release/cloud-run-images/specialist-runtime.requirements.lock /tmp/requirements.lock
RUN --network=none python -m pip install \
    --no-index \
    --only-binary=:all: \
    --require-hashes \
    --find-links=/wheelhouse \
    --requirement /tmp/requirements.lock \
    && rm -rf /wheelhouse /tmp/requirements.lock \
    && python -m pip check

RUN useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin azylgo
USER 10001:10001
