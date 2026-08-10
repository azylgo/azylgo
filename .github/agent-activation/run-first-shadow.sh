#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

REPO=/srv/azylgo-agent/repositories/first-shadow-run
TASK=/srv/azylgo-agent/tasks/first-shadow-run.json
PROVIDER=/srv/azylgo-agent/provider/worker.env
REPORT_RELATIVE=outputs/agent/first-shadow-run/run.json
AGENT_UID="$(id -u azylgo-agent)"
AGENT_GID="$(id -g azylgo-agent)"
EXPECTED_HEADING='# AzylGo application — bounded worker shadow validation'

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
test "$(head -n 1 "${REPO}/README.md")" = '# AzylGo application'

jq -n --arg sha "${BASE_SHA}" '{
  version:1,
  id:"first-shadow-run",
  risk:"ENG-0",
  baseSha:$sha,
  goal:"In README.md replace only the exact first heading # AzylGo application with # AzylGo application — bounded worker shadow validation. Do not change any other line or file. This is a disposable shadow validation and the patch must never be merged.",
  allowedPaths:["README.md"],
  requiredReads:["AGENTS.md","docs/codex-release-workflow.md"],
  checks:["diff-check","agent-policy-tests"],
  limits:{maxFiles:1,maxDiffLines:4,maxChangedBytes:200000,maxWallSeconds:600,maxToolCalls:16,maxTurns:10}
}' > "${TASK}"
chown azylgo-agent:azylgo-agent "${TASK}"
chmod 0640 "${TASK}"

STARTED_AT="$(date -u +%FT%TZ)"
START_EPOCH="$(date +%s)"
set +e
run_agent env AZYLGO_AGENT_MEMORY=2g AZYLGO_AGENT_CPUS=1.5 \
  bash /opt/azylgo-control/ops/agent-worker/run-container.sh "${REPO}" "${TASK}" "${PROVIDER}" \
  > /tmp/shadow-run-output.log 2> /tmp/shadow-run-error.log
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
    --arg error "$(tail -c 5000 /tmp/shadow-run-error.log)" \
    --arg output_tail "$(tail -c 5000 /tmp/shadow-run-output.log)" \
    --argjson exit_code "${RUN_STATUS}" \
    '{status:$status,mode:"shadow",risk:"ENG-0",started_at:$started_at,finished_at:$finished_at,base_sha:$base_sha,exit_code:$exit_code,error:$error,output_tail:$output_tail,pushed:false,merged:false,deployed:false}'
  rm -rf "${REPO}"
  rm -f "${TASK}"
  exit "${RUN_STATUS}"
fi

CHANGED="$(run_agent git -C "${REPO}" status --short)"
test "$(printf '%s\n' "${CHANGED}" | sed '/^$/d' | wc -l)" -eq 1
grep -Eq '^ M README\.md$' <<< "${CHANGED}"
test "$(head -n 1 "${REPO}/README.md")" = "${EXPECTED_HEADING}"
test "$(run_agent git -C "${REPO}" diff --numstat "${BASE_SHA}" -- README.md)" = $'1\t1\tREADME.md'
test -f "${REPO}/${REPORT_RELATIVE}"
jq -e '.status=="candidate" and .taskId=="first-shadow-run" and .risk=="ENG-0" and .changedPaths==["README.md"] and .changedLines==2 and (.checks|sort)==["agent-policy-tests","diff-check"]' "${REPO}/${REPORT_RELATIVE}" >/dev/null

DIFF="$(run_agent git -C "${REPO}" diff --no-ext-diff --no-renames "${BASE_SHA}" -- README.md)"
REPORT="$(cat "${REPO}/${REPORT_RELATIVE}")"

jq -n \
  --arg status success \
  --arg started_at "${STARTED_AT}" \
  --arg finished_at "${FINISHED_AT}" \
  --arg base_sha "${BASE_SHA}" \
  --arg changed_path "README.md" \
  --arg expected_heading "${EXPECTED_HEADING}" \
  --arg diff "${DIFF}" \
  --arg output_tail "$(tail -c 5000 /tmp/shadow-run-output.log)" \
  --argjson elapsed_seconds "$((END_EPOCH-START_EPOCH))" \
  --argjson worker_report "${REPORT}" \
  '{status:$status,mode:"shadow",risk:"ENG-0",started_at:$started_at,finished_at:$finished_at,elapsed_seconds:$elapsed_seconds,base_sha:$base_sha,changed_paths:[$changed_path],expected_heading:$expected_heading,diff:$diff,worker_report:$worker_report,runner_output_tail:$output_tail,pushed:false,merged:false,deployed:false}'

rm -rf "${REPO}"
rm -f "${TASK}"
