#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1-}:$#" in
  blue:1|green:1|faulty:1) ;;
  *) echo "Usage: bash scripts/package-release.sh blue|green|faulty" >&2; exit 2 ;;
esac

mkdir -p dist
work=$(mktemp -d dist/.package.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
commit=$(git rev-parse --verify HEAD)
version=$(node - "$1" "$commit" "$work" <<'NODE'
const fs = require('node:fs');
const { parseEnv } = require('node:util');
const { validateMetadata } = require('./src/config');
const [, , preset, commit, directory] = process.argv;
const release = validateMetadata({
  ...parseEnv(fs.readFileSync(`releases/${preset}.env`, 'utf8')),
  GIT_COMMIT: commit,
  BUILD_NUMBER: process.env.GITHUB_RUN_NUMBER ?? String(Date.now()),
});
fs.writeFileSync(`${directory}/release.json`, JSON.stringify(release, null, 2) + '\n');
console.log(release.APP_VERSION);
NODE
)

mkdir "$work/src" "$work/public"
cp package.json package-lock.json "$work/"
cp src/config.js src/server.js "$work/src/"
cp public/index.html public/app.js public/style.css "$work/public/"
(
  cd "$work"
  zip -qX release.zip package.json package-lock.json release.json src/*.js public/*
)
output="dist/switchlab-$version.zip"
mv "$work/release.zip" "$output"
echo "$output"
