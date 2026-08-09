#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage:
  ops/agent-worker/run-container.sh WORKTREE TASK_JSON PROVIDER_ENV

PROVIDER_ENV may contain only:
  AZYLGO_AGENT_API_KEY
  AZYLGO_AGENT_BASE_URL
  AZYLGO_AGENT_MODEL
  AZYLGO_QWEN_VERSION
  AZYLGO_AGENT_ALLOW_ENG2

The file must live outside the repository and must be readable only by the agent host user.
EOF
}

if [[ $# -ne 3 ]]; then
  usage >&2
  exit 64
fi

command -v podman >/dev/null 2>&1 || {
  echo "Rootless Podman is required." >&2
  exit 69
}
command -v jq >/dev/null 2>&1 || {
  echo "jq is required on the agent host." >&2
  exit 69
}

WORKTREE="$(realpath -e -- "$1")"
TASK_FILE="$(realpath -e -- "$2")"
ENV_FILE="$(realpath -e -- "$3")"
IMAGE="${AZYLGO_AGENT_IMAGE:-localhost/azylgo-qwen-worker:0.21.8}"
NETWORK="${AZYLGO_AGENT_NETWORK:-slirp4netns:allow_host_loopback=true}"
MEMORY="${AZYLGO_AGENT_MEMORY:-6g}"
CPUS="${AZYLGO_AGENT_CPUS:-3}"

[[ -e "${WORKTREE}/.git" ]] || {
  echo "WORKTREE is not a Git worktree: ${WORKTREE}" >&2
  exit 65
}
[[ -f "${TASK_FILE}" ]] || {
  echo "TASK_JSON must be a regular file." >&2
  exit 65
}
[[ -f "${ENV_FILE}" ]] || {
  echo "PROVIDER_ENV must be a regular file." >&2
  exit 65
}

if [[ "$(stat -c '%a' "${ENV_FILE}")" =~ [2367]$ ]]; then
  echo "PROVIDER_ENV must not be readable by group or others; use chmod 600." >&2
  exit 77
fi

while IFS= read -r line || [[ -n "${line}" ]]; do
  [[ -z "${line}" || "${line}" == \#* ]] && continue
  key="${line%%=*}"
  case "${key}" in
    AZYLGO_AGENT_API_KEY|AZYLGO_AGENT_BASE_URL|AZYLGO_AGENT_MODEL|AZYLGO_QWEN_VERSION|AZYLGO_AGENT_ALLOW_ENG2)
      ;;
    *)
      echo "Rejected key in PROVIDER_ENV: ${key}" >&2
      exit 77
      ;;
  esac
done < "${ENV_FILE}"

for required_key in AZYLGO_AGENT_API_KEY AZYLGO_AGENT_BASE_URL AZYLGO_AGENT_MODEL; do
  grep -qE "^${required_key}=.+" "${ENV_FILE}" || {
    echo "Missing ${required_key} in PROVIDER_ENV." >&2
    exit 78
  }
done

TASK_ID="$(jq -er '.id | select(type == "string")' "${TASK_FILE}")"
[[ "${TASK_ID}" =~ ^[a-z0-9][a-z0-9._-]{2,79}$ ]] || {
  echo "Task id is invalid." >&2
  exit 65
}

podman image exists "${IMAGE}" || {
  echo "Worker image is not present locally: ${IMAGE}" >&2
  exit 69
}

CONTAINER_NAME="azylgo-agent-${TASK_ID//./-}-$(date +%s)"

exec podman run \
  --rm \
  --pull=never \
  --name "${CONTAINER_NAME}" \
  --hostname azylgo-agent \
  --read-only \
  --userns=keep-id:uid=10001,gid=10001 \
  --cap-drop=all \
  --security-opt=no-new-privileges \
  --pids-limit=256 \
  --memory="${MEMORY}" \
  --cpus="${CPUS}" \
  --ulimit nofile=4096:4096 \
  --ipc=private \
  --network="${NETWORK}" \
  --log-driver=none \
  --stop-timeout=10 \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777 \
  --tmpfs /home/agent:rw,nosuid,nodev,size=256m,mode=0700,uid=10001,gid=10001 \
  --volume "${WORKTREE}:/workspace:rw,z" \
  --volume "${TASK_FILE}:/task/task.json:ro,z" \
  --workdir /workspace \
  --env-file "${ENV_FILE}" \
  --env AZYLGO_AGENT_ISOLATED=1 \
  --env HOME=/home/agent \
  --env TMPDIR=/tmp \
  "${IMAGE}" \
  --task /task/task.json \
  --execute
