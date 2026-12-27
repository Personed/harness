#!/usr/bin/env bash
set -euo pipefail

export CI=true
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=3072}"

# Vertra runs `npm install` before this build command. npm cannot resolve the
# pnpm-only `link:` protocol, so the repository declares tsc-compat with the
# equivalent `file:` protocol. Restore `link:` in the disposable deploy
# checkout so pnpm can install with the committed frozen lockfile.
node -e "const fs=require('node:fs');const p='package.json';const s=fs.readFileSync(p,'utf8');if(!s.includes('file:./scripts/tsc-compat')){throw new Error('tsc-compat file: dependency not found')}fs.writeFileSync(p,s.replace('file:./scripts/tsc-compat','link:./scripts/tsc-compat'))"

npx --yes pnpm@11.28.5 install --frozen-lockfile
npx --yes pnpm@11.28.5 run build
