#!/usr/bin/env bash
# Tests https://github.com/google/adk-python/pull/9043 with real Pub/Sub.
# Two Cloud Run services, google-adk 2.17.1 and the PR, get the same messages from push subscriptions with a dead-letter topic.
# Everything lives in a new project that is deleted at the end. No model is called.
# Run it in Cloud Shell (https://shell.cloud.google.com), it takes about 15 minutes:
#   git clone --depth 1 https://github.com/Koobi33/seams-lab && bash seams-lab/repro/adk-trigger-error-event/pubsub/run.sh
set -euo pipefail
cd "$(dirname "$0")"

billing=${BILLING:-$(gcloud billing accounts list --filter=open=true --limit=1 --format='value(name.basename())')}
[ -n "$billing" ] || { echo "No open billing account. Cloud Run needs one: https://console.cloud.google.com/billing"; exit 1; }
project=adk-9043-$RANDOM$RANDOM
echo "This creates the project $project with the billing account $billing, runs two small Cloud Run services for about 15 minutes and deletes the project."
echo "If the terminal closes halfway: gcloud projects delete $project"
read -rp "Go on? [y/N] " yes
[ "$yes" = y ] || exit 1

step() { echo; echo "== $*"; }
retry() { # a new permission takes a minute or two to work
  local n
  for n in 1 2 3 4 5 6 7 8 9; do "$@" && return; echo "... again in 20 seconds"; sleep 20; done
  return 1
}

step "Project"
gcloud projects create "$project" --name="ADK PR 9043" --quiet
trap 'step "Delete the project"; gcloud projects delete "$project" --quiet' EXIT
gcloud billing projects link "$project" --billing-account="$billing" --quiet > /dev/null
export CLOUDSDK_CORE_PROJECT=$project CLOUDSDK_RUN_REGION=us-central1 CLOUDSDK_CORE_DISABLE_PROMPTS=1
number=$(gcloud projects describe "$project" --format='value(projectNumber)')
retry gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com pubsub.googleapis.com
retry gcloud projects add-iam-policy-binding "$project" --member="serviceAccount:$number-compute@developer.gserviceaccount.com" --role=roles/run.builder --condition=None > /dev/null

step "Cloud Run"
size="--no-allow-unauthenticated --min-instances=1 --max-instances=1 --memory=1Gi"
retry gcloud run deploy release --source=. $size --set-env-vars=ADK=release
image=$(gcloud run services describe release --format='value(spec.template.spec.containers[0].image)')
retry gcloud run deploy pr --image="$image" $size --set-env-vars=ADK=pr

step "Pub/Sub"
gcloud iam service-accounts create pubsub-push
push=pubsub-push@$project.iam.gserviceaccount.com
gcloud beta services identity create --service=pubsub.googleapis.com || true # it may exist already
agent=serviceAccount:service-$number@gcp-sa-pubsub.iam.gserviceaccount.com
for side in release pr; do
  url=$(gcloud run services describe $side --format='value(status.url)')
  for who in "serviceAccount:$push" "user:$(gcloud config get-value account)"; do
    retry gcloud run services add-iam-policy-binding $side --member="$who" --role=roles/run.invoker > /dev/null
  done
  gcloud pubsub topics create $side-in $side-dead
  gcloud pubsub subscriptions create $side-dead --topic=$side-dead
  gcloud pubsub subscriptions create $side-in --topic=$side-in --ack-deadline=60 \
    --push-endpoint="$url/apps/payer/trigger/pubsub" --push-auth-service-account="$push" \
    --dead-letter-topic=$side-dead --max-delivery-attempts=5 --min-retry-delay=1s --max-retry-delay=10s
  retry gcloud pubsub topics add-iam-policy-binding $side-dead --member="$agent" --role=roles/pubsub.publisher > /dev/null
  retry gcloud pubsub subscriptions add-iam-policy-binding $side-in --member="$agent" --role=roles/pubsub.subscriber > /dev/null
done

out=$(mktemp -d)
send() { gcloud pubsub topics publish "$1-in" --message="$2" < /dev/null > /dev/null; }
report() { curl -sf -H "Authorization: Bearer $(gcloud auth print-identity-token)" "$(gcloud run services describe "$1" --format='value(status.url)')/report"; }
wait_for() { # wait_for COMMAND...: try it every 10 seconds, for 10 minutes at most
  local n
  for n in $(seq 60); do "$@" && return; sleep 10; done
  echo "Gave up waiting for: $*"
  return 1
}
delivered() { send "$1" '{"name": "hello", "case": "answers"}' && report "$1" | grep -q hello; }
dead_letters() { gcloud pubsub subscriptions pull "$1-dead" --auto-ack --limit=50 --format=json; }
dead_letter_arrived() { dead_letters "$1" | grep -q ackId; }
quiet() { # nothing new for 90 seconds
  local before=$(report "$1")
  sleep 90
  [ -n "$before" ] && [ "$before" = "$(report "$1")" ]
}

step "Wait until deliveries and dead letters get through"
for side in release pr; do
  wait_for delivered $side
  send $side '{"name": "hello, dead letter", "case": "raises"}'
  wait_for dead_letter_arrived $side
done

step "The messages"
for side in release pr; do
  python3 cases.py | while read -r message; do send $side "$message"; done
done
for side in release pr; do
  wait_for quiet $side
  report $side > "$out/$side.json"
  for n in 1 2 3 4 5; do dead_letters $side > "$out/$side-dead-$n.json"; done
done

step "Result, raw files in $out"
python3 report.py "$out" | tee "$out/table.md"
