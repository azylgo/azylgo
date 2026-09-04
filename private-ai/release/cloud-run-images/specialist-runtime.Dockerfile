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

FROM ${PYTHON_IMAGE} AS native-runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libgl1=1.6.0-1 \
        libglib2.0-0=2.74.6-2+deb12u9 \
        libgomp1=12.2.0-14+deb12u1 \
    && rm -rf /var/lib/apt/lists/*

FROM native-runtime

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

RUN --network=none python -c "from paddlex.utils.deps import require_extra; require_extra('ocr'); import cv2; from paddleocr import PaddleOCRVL"

RUN useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin azylgo
USER 10001:10001
