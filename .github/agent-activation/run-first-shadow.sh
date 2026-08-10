#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

REPO=/srv/azylgo-agent/repositories/first-shadow-run
TASK=/srv/azylgo-agent/tasks/first-shadow-run.json
PROVIDER=/srv/azylgo-agent/provider/worker.env
AGENT_UID="$(id -u azylgo-agent)"
AGENT_GID="$(id -g azylgo-agent)"

run_agent() {
  (
    cd /
    sudo -u azylgo-agent env \
      HOME=/home/azylgo-agent \
      XDG_RUNTIME_DIR="/run/user/${AGENT_UID}" \
      PATH=/usr/local/bin:/usr/bin:/bin \
      GIT_CONFIG_NOSYSTEM=1 \
      GIT_CONFIG_GLOBAL=/dev/null \
      GIT_TERMINAL_PROMPT=0 \
      "$@"
  )
}

rm -rf "${REPO}"
install -d -m 0750 -o azylgo-agent -g azylgo-agent "${REPO}"
run_agent git -C "${REPO}" init -q
run_agent git -C "${REPO}" fetch -q /srv/azylgo-agent/source/azylgo.bundle refs/heads/bundle/main
run_agent git -C "${REPO}" checkout -q -b worker/first-shadow-run FETCH_HEAD
BASE_SHA="$(run_agent git -C "${REPO}" rev-parse HEAD)"
test -z "$(run_agent git -C "${REPO}" remote)"
install -d -m 0750 -o azylgo-agent -g azylgo-agent "${REPO}/docs/agent-shadow"

jq -n --arg sha "${BASE_SHA}" '{
  version:1,
  id:"first-shadow-run",
  risk:"ENG-0",
  baseSha:$sha,
  goal:"Create docs/agent-shadow/openrouter-first-run.md as a disposable shadow-mode validation. The file must have the title # AzylGo external worker shadow run, one short paragraph stating that it was generated only to validate the isolated coding worker and must never be merged, and a three-item checklist confirming the exact base SHA, no production access, and no direct provider-key access. Change no other file.",
  allowedPaths:["docs/agent-shadow/openrouter-first-run.md"],
  requiredReads:["AGENTS.md","docs/codex-release-workflow.md"],
  checks:["diff-check","agent-policy-tests"],
  limits:{maxFiles:1,maxDiffLines:80,maxChangedBytes:10000,maxWallSeconds:600,maxToolCalls:24,maxTurns:14}
}' > "${TASK}"
chown azylgo-agent:azylgo-agent "${TASK}"
chmod 0640 "${TASK}"

STARTED_AT="$(date -u +%FT%TZ)"
START_EPOCH="$(date +%s)"
set +e
run_agent env AZYLGO_AGENT_MEMORY=2g AZYLGO_AGENT_CPUS=1.5 \
  bash /opt/azylgo-control/ops/agent-worker/run-container.sh "${REPO}" "${TASK}" "${PROVIDER}" \
  > /tmp/shadow-run-output.json 2> /tmp/shadow-run-error.log
RUN_STATUS=$?
set -e
END_EPOCH="$(date +%s)"
FINISHED_AT="$(date -u +%FT%TZ)"

if [[ ${RUN_STATUS} -ne 0 ]]; then
  jq -n \
    --arg status failure \
    --arg started_at "${STARTED_AT}" \
    --arg finished_at "${FINISHED_AT}" \
    --arg base_sha "${BASE_SHA}" \
    --arg error "$(tail -c 3000 /tmp/shadow-run-error.log)" \
    --argjson exit_code "${RUN_STATUS}" \
    '{status:$status,started_at:$started_at,finished_at:$finished_at,base_sha:$base_sha,exit_code:$exit_code,error:$error}'
  exit "${RUN_STATUS}"
fi

test -f "${REPO}/docs/agent-shadow/openrouter-first-run.md"
CHANGED="$(run_agent git -C "${REPO}" status --short)"
test "$(printf '%s\n' "${CHANGED}" | grep -c 'docs/agent-shadow/openrouter-first-run.md')" -eq 1
test "$(printf '%s\n' "${CHANGED}" | sed '/^$/d' | wc -l)" -eq 1
CONTENT="$(cat "${REPO}/docs/agent-shadow/openrouter-first-run.md")"
grep -q '^# AzylGo external worker shadow run$' <<< "${CONTENT}"

jq -n \
  --arg status success \
  --arg started_at "${STARTED_AT}" \
  --arg finished_at "${FINISHED_AT}" \
  --arg base_sha "${BASE_SHA}" \
  --arg changed_path "docs/agent-shadow/openrouter-first-run.md" \
  --arg content "${CONTENT}" \
  --argjson elapsed_seconds "$((END_EPOCH-START_EPOCH))" \
  --argjson postflight "$(cat /tmp/shadow-run-output.json)" \
  '{status:$status,mode:"shadow",risk:"ENG-0",started_at:$started_at,finished_at:$finished_at,elapsed_seconds:$elapsed_seconds,base_sha:$base_sha,changed_paths:[$changed_path],generated_content:$content,postflight:$postflight,pushed:false,merged:false,deployed:false}'

rm -rf "${REPO}"
rm -f "${TASK}"
