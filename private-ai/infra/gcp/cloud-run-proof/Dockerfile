FROM vllm/vllm-openai@sha256:f2309d913a07da49ea20b2a694703f4cfcb5ad8e7437ec0f26145479ac01e002

COPY cloud_run_gpu_proof.py /opt/azylgo/cloud_run_gpu_proof.py

ENV HF_HUB_DISABLE_TELEMETRY=1 \
    VLLM_NO_USAGE_STATS=1 \
    DO_NOT_TRACK=1 \
    PYTHONUNBUFFERED=1

ENTRYPOINT ["python3", "/opt/azylgo/cloud_run_gpu_proof.py"]
