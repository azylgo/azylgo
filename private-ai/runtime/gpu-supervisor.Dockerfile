ARG VLLM_IMAGE
FROM ${VLLM_IMAGE}

ENV HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    VLLM_NO_USAGE_STATS=1 \
    VLLM_LOGGING_LEVEL=WARNING \
    DO_NOT_TRACK=1

COPY --chown=10001:10001 adapters/azylgo_specialists /opt/azylgo/azylgo_specialists
COPY --chown=10001:10001 gpu-supervisor/supervisor.py /opt/azylgo/gpu-supervisor.py
COPY --chown=10001:10001 gpu-supervisor/one_shot_proof.py /opt/azylgo/gpu_one_shot_proof.py
COPY --chown=0:0 --chmod=0444 gpu-supervisor/harmony_vocab.py /opt/azylgo/harmony_vocab.py
COPY --chown=0:0 --chmod=0444 gpu-supervisor/o200k_base.tiktoken /opt/azylgo/tiktoken-encodings/o200k_base.tiktoken
ENV PYTHONPATH=/opt/azylgo
USER 10001:10001
EXPOSE 8000
ENTRYPOINT ["python3", "/opt/azylgo/gpu-supervisor.py"]
