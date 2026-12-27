#!/usr/bin/env bash
set -euo pipefail

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export CI=true

corepack enable
corepack prepare pnpm@11.28.5 --activate

pnpm install --frozen-lockfile
pnpm run build
