FROM node:26-bookworm-slim

ENV CI=true \
    NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=3072 \
    PORT=80 \
    DSH_VERTRA_DATA_DIR=/app/.vertra-data \
    PATH=/srv/dsh/node_modules/.bin:$PATH

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        file \
        git \
        jq \
        make \
        g++ \
        openssh-client \
        pkg-config \
        procps \
        python3 \
        ripgrep \
        unzip \
        zip \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@11.28.5

WORKDIR /srv/dsh

COPY . .

# The repository declares tsc-compat with npm's file: protocol. Restore the
# pnpm link: protocol in the image build so the committed lockfile stays frozen.
# Vertra strips .git from the context; DSH's build embeds a commit hash, so a
# throwaway empty commit satisfies git rev-parse HEAD and is removed after.
# The build runs serially and artifacts-only: the aggregate type checks exceed
# the builder RAM and produce no runtime artifacts.
RUN node -e "const fs=require('node:fs');const p='package.json';const s=fs.readFileSync(p,'utf8');if(!s.includes('file:./scripts/tsc-compat')){throw new Error('tsc-compat file: dependency not found')}fs.writeFileSync(p,s.replace('file:./scripts/tsc-compat','link:./scripts/tsc-compat'))" \
    && pnpm install --frozen-lockfile \
    && git init --quiet \
    && git config user.email vertra-build@localhost \
    && git config user.name "Vertra build" \
    && git commit --quiet --allow-empty -m "Vertra image build" \
    && DSH_BUILD_CLIENT_PROFILE=official NODE_OPTIONS=--max-old-space-size=2048 ./node_modules/.bin/tsx scripts/build.ts --scope artifacts --stage-dsh-docs --serial \
    && rm -rf .git \
    && chmod -R a+rX /srv/dsh

EXPOSE 80

CMD ["node", "vertra/start.mjs"]
