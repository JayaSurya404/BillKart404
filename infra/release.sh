#!/usr/bin/env bash
# Manual, protected GitHub environments only. No infrastructure or migration privileges.
set -euo pipefail
stage=${1:?}
[[ "$stage" == staging || "$stage" == production ]]
[[ "$ACCOUNT" =~ ^[0-9]{12}$ && "$API_ORIGIN" =~ ^https://[a-z0-9.-]+$ ]]
[[ "$AWS_REGION" == ap-south-1 && "$GITHUB_REF" == refs/heads/main ]]
[[ "$(aws sts get-caller-identity --query Account --output text)" == "$ACCOUNT" ]]
service="billkart-$stage"
registry="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com"
repo="$registry/$service"
tag="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
login() {
  aws ecr get-login-password | docker login --username AWS --password-stdin "$1"
}
login "$registry"
if [[ "$stage" == staging ]]; then
  docker build --provenance=false -f infra/api.Dockerfile -t "$repo:$tag" .
else
  [[ "$STAGED_IMAGE" =~ ^[0-9]{12}\.dkr\.ecr\.ap-south-1\.amazonaws\.com/billkart-staging@sha256:[a-f0-9]{64}$ ]]
  [[ "${STAGED_IMAGE%%/*}" != "$registry" ]]
  login "${STAGED_IMAGE%%/*}"
  docker pull "$STAGED_IMAGE"
  docker tag "$STAGED_IMAGE" "$repo:$tag"
fi
docker push "$repo:$tag"
digest=$(aws ecr describe-images --repository-name "$service" --image-ids "imageTag=$tag" --query 'imageDetails[0].imageDigest' --output text)
[[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]
if [[ "$stage" == production ]]; then
  [[ "$digest" == "${STAGED_IMAGE##*@}" ]]
fi
image="$repo@$digest"
current() {
  aws ecs describe-services --cluster "$service" --services "$service" --query 'services[0].taskDefinition' --output text
}
stable() {
  aws ecs wait services-stable --cluster "$service" --services "$service" &&
    [[ "$(current)" == "$1" ]] &&
    WEBSOCKETS_MAX_REDIRECTS=1 .venv/bin/python infra/probe.py "$API_ORIGIN" "$web_origin"
}
roll() {
  aws ecs update-service --cluster "$service" --service "$service" --task-definition "$1" >/dev/null
}
old=$(current)
[[ "$old" == "arn:aws:ecs:$AWS_REGION:$ACCOUNT:task-definition/$service:"* ]]
# Copy only registration fields. Keep secret references and execution identity unchanged.
spec=$(aws ecs describe-task-definition --task-definition "$old" --query taskDefinition --output json |
  jq -ce --arg image "$image" --arg stage "$stage" '
    select((.containerDefinitions|length)==1 and .containerDefinitions[0].name=="api") |
    select(any(.containerDefinitions[0].environment[]; .name=="ENVIRONMENT" and .value==$stage)) |
    del(.taskDefinitionArn,.revision,.status,.requiresAttributes,.compatibilities,.registeredAt,.registeredBy,.deregisteredAt) |
    .containerDefinitions[0].image=$image')
web_origin=$(jq -er '[.containerDefinitions[0].environment[] | select(.name=="WEB_ORIGIN") | .value] | select(length==1) | .[0]' <<<"$spec")
stable "$old"
next=$(aws ecs register-task-definition --cli-input-json "$spec" --query taskDefinition.taskDefinitionArn --output text)
[[ "$(current)" == "$old" ]]
roll "$next"
if ! stable "$next"; then
  if [[ "$(current)" == "$next" ]]; then roll "$old"; fi
  stable "$old"
  echo "Candidate failed. Previous task verified." >&2
  exit 1
fi
echo "image=$image" >> "$GITHUB_OUTPUT"
