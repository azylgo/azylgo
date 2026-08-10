#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'USAGE'
Usage:
  ops/agent-worker/run-container.sh WORKER_REPOSITORY TASK_JSON PROVIDER_ENV

PROVIDER_ENV may contain only:
  AZYLGO_AGENT_API_KEY
  AZYLGO_AGENT_BASE_URL
  AZYLGO_AGENT_MODEL
  AZYLGO_QWEN_VERSION
  AZYLGO_AGENT_ALLOW_ENG2

Run this launcher from the reviewed control checkout. WORKER_REPOSITORY must be a separate,
disposable full clone with a real .git directory and no Git remote. The provider file must
live outside both repositories and be readable only by the agent-host user.
USAGE
}

if [[ $# -ne 3 ]]; then
  usage >&2
  exit 64
fi

for command in podman jq node git flock timeout realpath stat grep sed tail id; do
  command -v "${command}" >/dev/null 2>&1 || {
    echo "Missing required host command: ${command}" >&2
    exit 69
  }
done

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
CONTROL_ROOT="$(realpath -e -- "${SCRIPT_DIR}/../..")"
WORKTREE="$(realpath -e -- "$1")"
TASK_FILE="$(realpath -e -- "$2")"
ENV_FILE="$(realpath -e -- "$3")"
IMAGE="${AZYLGO_AGENT_IMAGE:-localhost/azylgo-qwen-worker:0.21.8}"
NETWORK="${AZYLGO_AGENT_NETWORK:-slirp4netns:allow_host_loopback=true}"
MEMORY="${AZYLGO_AGENT_MEMORY:-6g}"
CPUS="${AZYLGO_AGENT_CPUS:-3}"
LOCK_FILE="${AZYLGO_AGENT_LOCK_FILE:-/tmp/azylgo-agent-writer.lock}"

case "${WORKTREE}/" in
  "${CONTROL_ROOT}/"*)
    echo "WORKER_REPOSITORY must be separate from the reviewed control checkout." >&2
    exit 65
    ;;
esac

[[ -d "${WORKTREE}/.git" && ! -L "${WORKTREE}/.git" ]] || {
  echo "WORKER_REPOSITORY must be a standalone clone with a real .git directory." >&2
  exit 65
}
[[ -f "${TASK_FILE}" && ! -L "${TASK_FILE}" ]] || {
  echo "TASK_JSON must be a regular non-symlink file." >&2
  exit 65
}
[[ -f "${ENV_FILE}" && ! -L "${ENV_FILE}" ]] || {
  echo "PROVIDER_ENV must be a regular non-symlink file." >&2
  exit 65
}

ENV_OWNER="$(stat -c '%u' "${ENV_FILE}")"
ENV_MODE="$(stat -c '%a' "${ENV_FILE}")"
if [[ "${ENV_OWNER}" != "$(id -u)" ]]; then
  echo "PROVIDER_ENV must be owned by the current agent-host user." >&2
  exit 77
fi
if (( (8#${ENV_MODE} & 077) != 0 )); then
  echo "PROVIDER_ENV must not be readable, writable or executable by group or others; use chmod 600." >&2
  exit 77
fi

TASK_MODE="$(stat -c '%a' "${TASK_FILE}")"
if (( (8#${TASK_MODE} & 022) != 0 )); then
  echo "TASK_JSON must not be writable by group or others." >&2
  exit 77
fi

SEEN_KEYS=""
while IFS= read -r line || [[ -n "${line}" ]]; do
  line="${line%$'\r'}"
  [[ -z "${line}" || "${line}" == \#* ]] && continue
  [[ "${line}" == *=* ]] || {
    echo "Malformed line in PROVIDER_ENV." >&2
    exit 77
  }
  key="${line%%=*}"
  [[ "${key}" =~ ^[A-Z0-9_]+$ ]] || {
    echo "Rejected malformed key in PROVIDER_ENV: ${key}" >&2
    exit 77
  }
  case "${key}" in
    AZYLGO_AGENT_API_KEY|AZYLGO_AGENT_BASE_URL|AZYLGO_AGENT_MODEL|AZYLGO_QWEN_VERSION|AZYLGO_AGENT_ALLOW_ENG2)
      ;;
    *)
      echo "Rejected key in PROVIDER_ENV: ${key}" >&2
      exit 77
      ;;
  esac
  if grep -qxF "${key}" <<< "${SEEN_KEYS}"; then
    echo "Duplicate key in PROVIDER_ENV: ${key}" >&2
    exit 77
  fi
  SEEN_KEYS+="${key}"$'\n'
done < "${ENV_FILE}"

for required_key in AZYLGO_AGENT_API_KEY AZYLGO_AGENT_BASE_URL AZYLGO_AGENT_MODEL; do
  grep -qE "^${required_key}=.+" "${ENV_FILE}" || {
    echo "Missing ${required_key} in PROVIDER_ENV." >&2
    exit 78
  }
done

PROVIDER_KEY="$(sed -n 's/^AZYLGO_AGENT_API_KEY=//p' "${ENV_FILE}" | tail -n 1)"
PROVIDER_BASE_URL="$(sed -n 's/^AZYLGO_AGENT_BASE_URL=//p' "${ENV_FILE}" | tail -n 1)"
[[ "${PROVIDER_KEY}" =~ ^local-gateway-[A-Za-z0-9._-]{8,96}$ ]] || {
  echo "PROVIDER_ENV may contain only a non-provider local-gateway token." >&2
  exit 77
}
[[ "${PROVIDER_BASE_URL}" =~ ^http://host\.containers\.internal:[0-9]{2,5}/ ]] || {
  echo "PROVIDER_ENV must point to an explicit host.containers.internal local gateway." >&2
  exit 77
}

ALLOW_ENG2="$(sed -n 's/^AZYLGO_AGENT_ALLOW_ENG2=//p' "${ENV_FILE}" | tail -n 1)"
[[ -z "${ALLOW_ENG2}" || "${ALLOW_ENG2}" == "0" || "${ALLOW_ENG2}" == "1" ]] || {
  echo "AZYLGO_AGENT_ALLOW_ENG2 must be 0 or 1." >&2
  exit 77
}

TASK_ID="$(jq -er '.id | select(type == "string")' "${TASK_FILE}")"
[[ "${TASK_ID}" =~ ^[a-z0-9][a-z0-9._-]{2,79}$ ]] || {
  echo "Task id is invalid." >&2
  exit 65
}

podman image exists "${IMAGE}" || {
  echo "Worker image is not present locally: ${IMAGE}" >&2
  exit 69
}

GUARD_ENV=(
  env -i
  "PATH=${PATH}"
  "HOME=/tmp"
  "LANG=${LANG:-C.UTF-8}"
  "LC_ALL=${LC_ALL:-${LANG:-C.UTF-8}}"
  "AZYLGO_AGENT_ALLOW_ENG2=${ALLOW_ENG2:-0}"
)

PREFLIGHT_JSON="$("${GUARD_ENV[@]}" node "${CONTROL_ROOT}/tools/agent/host-guard.mjs" \
  --mode preflight \
  --repo "${WORKTREE}" \
  --task "${TASK_FILE}")"
MAX_WALL_SECONDS="$(jq -er '.limits.maxWallSeconds | select(type == "number")' <<< "${PREFLIGHT_JSON}")"
WATCHDOG_SECONDS="$((MAX_WALL_SECONDS + 90))"

exec 9>"${LOCK_FILE}"
flock -n 9 || {
  echo "Another write worker is active. Initial rollout permits one writer at a time." >&2
  exit 75
}

CONTAINER_NAME="azylgo-agent-${TASK_ID//./-}-$(date +%s)-$$"
cleanup() {
  podman rm --force "${CONTAINER_NAME}" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

set +e
timeout --foreground --signal=TERM --kill-after=20s "${WATCHDOG_SECONDS}s" \
  podman run \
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
    --ulimit core=0:0 \
    --ulimit nofile=4096:4096 \
    --ipc=private \
    --network="${NETWORK}" \
    --add-host=host.containers.internal:10.0.2.2 \
    --log-driver=none \
    --stop-timeout=10 \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777 \
    --tmpfs /home/agent:rw,nosuid,nodev,size=256m,mode=0700,uid=10001,gid=10001 \
    --volume "${WORKTREE}:/workspace:rw,z" \
    --volume "${WORKTREE}/.git:/workspace/.git:ro" \
    --volume "${TASK_FILE}:/task/task.json:ro,z" \
    --workdir /workspace \
    --env-file "${ENV_FILE}" \
    --env AZYLGO_AGENT_ISOLATED=1 \
    --env HOME=/home/agent \
    --env TMPDIR=/tmp \
    --env GIT_OPTIONAL_LOCKS=0 \
    --env GIT_TERMINAL_PROMPT=0 \
    --env QWEN_CODE_UNATTENDED_RETRY=0 \
    "${IMAGE}" \
    --task /task/task.json \
    --execute
CONTAINER_STATUS=$?
set -e

if [[ ${CONTAINER_STATUS} -eq 124 || ${CONTAINER_STATUS} -eq 137 ]]; then
  echo "Worker exceeded the outer ${WATCHDOG_SECONDS}s watchdog." >&2
  exit 70
fi
if [[ ${CONTAINER_STATUS} -ne 0 ]]; then
  echo "Worker container failed with status ${CONTAINER_STATUS}." >&2
  exit "${CONTAINER_STATUS}"
fi

POSTFLIGHT_JSON="$("${GUARD_ENV[@]}" node "${CONTROL_ROOT}/tools/agent/host-guard.mjs" \
  --mode postflight \
  --repo "${WORKTREE}" \
  --task "${TASK_FILE}")"

trap - EXIT INT TERM
printf '%s\n' "${POSTFLIGHT_JSON}"
