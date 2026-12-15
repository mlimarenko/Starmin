#!/usr/bin/env bash
set -euo pipefail
umask 077

die() {
  printf 'Starmin: %s\n' "$*" >&2
  exit 1
}

if [[ -z ${BASH_SOURCE[0]:-} ]]; then
  version='0.0.4'
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Use install.sh from a published release.'
  [[ ! -L starmin ]] || die 'Refusing to install into a symbolic link.'
  if [[ -f starmin/.env && -f starmin/compose.yaml ]]; then
    echo 'Keeping the existing installation. To start: cd starmin && docker compose up -d'
    exit 0
  fi
  [[ ! -e starmin ]] || die 'The starmin path already exists. Choose another parent directory.'
  exec 0</dev/tty || die 'Run this command in an interactive terminal.'
  docker compose version >/dev/null || die 'Docker with Compose v2 is required.'
  stage=$(mktemp -d .starmin.XXXXXXXX)
  trap 'rm -rf -- "$stage"' EXIT
  curl -fsSL "https://github.com/mlimarenko/starmin/archive/refs/tags/v${version}.tar.gz" |
    tar -xz --strip-components=1 -C "$stage"
  [[ -f $stage/install.sh ]] || die 'Incomplete release archive.'
  mv -Tn -- "$stage" starmin
  [[ ! -d $stage ]] || die 'The starmin directory appeared during download.'
  trap - EXIT
  echo "Installing Starmin $version in $PWD/starmin"
  echo 'If you cancel before saving settings, resume with: cd starmin && bash install.sh'
  exec bash starmin/install.sh
fi

cd -- "$(dirname -- "$0")"
if [[ -e .env || -L .env ]]; then
  echo 'Keeping the existing .env, secrets and database. To start: docker compose up -d'
  exit 0
fi
[[ ! -e secrets && ! -L secrets ]] || die 'Restore the matching .env for the existing secrets directory.'
[[ -f compose.yaml && -f .env.example && -f deploy/nginx.conf ]] || die 'Unpack the complete release archive first.'
docker compose version >/dev/null || die 'Docker with Compose v2 is required.'
project=${COMPOSE_PROJECT_NAME:-starmin}
volumes=$(docker volume ls -q --filter "label=com.docker.compose.project=$project")
[[ -z $volumes ]] || die 'Found existing volumes for this project. Restore .env and secrets before starting.'

image=$(awk '$1 == "image:" && $2 ~ /^docker\.io\/pipingspace\/starmin:/ {print $2}' compose.yaml)
[[ $image =~ :[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Use compose.yaml from a published release.'

read -r -p 'Stalwart URL (https://mail.example.com): ' origin
origin=${origin%/}
[[ $origin =~ ^https://[a-zA-Z0-9][a-zA-Z0-9.-]*(:[0-9]{1,5})?$ ]] ||
  die 'Enter an HTTPS origin without a path, query or credentials.'
read -r -p 'Stalwart service login: ' login
[[ $login =~ ^[a-zA-Z0-9_.+@-]+$ ]] || die 'Invalid service login.'
IFS= read -rs -p 'Stalwart service password: ' service_password
IFS= read -rs -p $'\nLocal administrator password: ' admin_password
IFS= read -rs -p $'\nRepeat administrator password: ' confirm
printf '\n'
[[ -n $service_password && -n $admin_password ]] || die 'Passwords must not be empty.'
[[ $admin_password == "$confirm" ]] || die 'Administrator passwords do not match.'

hash=$(printf '%s' "$admin_password" | docker run --rm -i --network none "$image" hash-password)
unset admin_password confirm
[[ $hash == '$argon2id$'* ]] || die 'The image did not return an Argon2id hash.'

mkdir secrets
printf '%s' "$service_password" >secrets/stalwart_password
unset service_password
printf '%s' "$hash" >secrets/admin_password_hash
od -An -N32 -tx1 /dev/urandom | tr -d ' \n' >secrets/db_password
head -c 32 /dev/urandom >secrets/user_token_key
chmod 0400 secrets/*
uid=$(id -u)
if (( uid == 0 )); then
  uid=10001
  chown "$uid" secrets/*
fi

sed -e "s|^STARMIN__STALWART__BASE_URL=.*|STARMIN__STALWART__BASE_URL=$origin|" \
    -e "s|^STARMIN__USER__UPSTREAM__BASE_URL=.*|STARMIN__USER__UPSTREAM__BASE_URL=$origin|" \
    -e "s|^STARMIN__STALWART__USERNAME=.*|STARMIN__STALWART__USERNAME=$login|" \
    -e "s|^STARMIN_UID=.*|STARMIN_UID=$uid|" .env.example >.env

docker compose up -d --wait --wait-timeout 120
echo 'Sign in as admin at http://localhost:8080/admin/'
echo 'For webmail at http://localhost:8080/, configure Stalwart OAuth in .env. See docs/webmail.md.'
