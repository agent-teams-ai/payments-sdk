# Release candidates and npm publication

The repository's [Release candidate workflow](../.github/workflows/release.yaml) produces four audited versioned package tarballs, `SHA256SUMS`, a source/CI manifest and a GitHub **prerelease**. It never invokes `npm publish`; the separate [Publish npm workflow](#npm-publication) does. Package version `0.10.0` in source does not imply an existing npm release, live Paddle qualification or production readiness.

**Current runtime qualification, 2026-10-21:** official corrected Node 24.22.1 LTS and 26.12.1 binaries pass the bounded unmodified-fetch probe. The [runtime qualification record](runtime-security-admission.md) owns their checksum/source evidence, and the [reviewed hosted baselines](qualification.md#reviewed-hosted-baselines) passed. Each later candidate still requires successful exact-commit main-push Checks. These artifacts remain integration/fixture prereleases; separate account and deployment gates still apply. Generated release notes link the runtime qualification and do not claim production admission.

## Exact-commit release admission

Release starts from an explicit `v<version>` tag push, or a manual workflow dispatch from `main` with an explicit version tag and full lowercase 40-character commit SHA. All four package versions must match that tag. A manual run can create its requested missing tag only after the target passes the same admission checks.

The read-only candidate job:

1. Loads the maintained release tools from trusted `main` and verifies that the requested exact commit is an ancestor of `origin/main`. Existing local/remote release tags must resolve to that commit.
2. Queries the authoritative repository's `checks.yaml` workflow, requiring the latest exact-SHA **main push** run to be completed/successful and its **Required checks** aggregate job to be completed/successful. Pull-request, fork, feature-branch, skipped and failed runs cannot authorize a release.
3. Downloads the unexpired `release-dry-run` artifact from that admitted run ID. It reuses the packages already built, packed and consumed in CI; release tooling never rebuilds or repacks those archives.
4. Requires exactly the four expected versioned tarballs. The shared archive auditor checks package name/version, ESM entry/declarations, exports/license, safe paths, no source/tests/node_modules, resolved workspace/catalog protocols and no Engineering Foundation runtime dependency.
5. Computes SHA-256 for each tarball and writes `release-manifest.json` with repository, commit, tag, exact Checks URL, package versions/digests and `npmPublished:false`. It uploads the candidate bundle as `payments-<tag>-<commit>` for 90 days.

Only the dependent release job receives `contents:write`. It downloads this workflow's admitted bundle, verifies its manifest/tarball digests, resolves the remote tag again, and creates the GitHub prerelease with the six assets. If the tag is annotated, it resolves the commit through the public GitHub Git API. Existing releases/assets are never overwritten or edited; conflicting identities fail visibly.

Both jobs first install the maintained `main` checkout's frozen workspace dependencies with `pnpm install --frozen-lockfile --ignore-scripts`. The SHA-pinned pnpm setup action selects the exact `packageManager` version, currently **11.25.0**; Node setup shares the same pnpm store cache as Checks through the root lockfile. This bootstrap supplies the development-only `node-or-bun` adapter used by the shared captured-command helper. Lifecycle scripts stay disabled, and no package build or pack command runs. Installed tooling comes from trusted `main`; the four delivered archive bytes come only from the admitted exact-commit CI artifact. A missing cache changes install cost, not admission or artifact identity.

No pull-request event triggers this workflow. Default permissions are read-only, checkout credentials are not persisted, all Actions use full commit SHAs, and untrusted inputs enter commands as environment values/argument arrays rather than shell interpolation. The workflow uses the hosted runner's `gh`, Git and tar plus the frozen development tooling above; it introduces no npm publication secret. `GH_TOKEN` is provided only to the admission and GitHub prerelease publication steps, not dependency installation.

Protect `main` with Required checks, and restrict creation/update/deletion of `v*` release tags to trusted maintainers/automation. Treat release tags as immutable. GitHub's repository/organization policy must admit the SHA-pinned Actions and the release job's narrowly scoped token. These controls establish who may select a trusted release; they do not add an environment/manual approval step to normal authorized artifact delivery.

## Create a candidate

The examples below target the next `0.10.0` candidate and become usable after its matching release exists. Existing releases through `v0.9.0` remain unchanged. The 0.10 examples stay pending the [registry qualification](migrations/0.10.md). First merge the reviewed source and wait for its main-push Checks run to succeed. Its dry-run artifacts currently expire after seven days; an expired artifact requires rerunning the original main-push Checks run to produce the exact commit's packages, or choosing a newly qualified main commit. A manual Checks dispatch is a different event and cannot substitute for this main-push gate. A PR's green check alone is insufficient.

For an existing versioned main commit, an authorized maintainer can push an explicit tag:

```sh
git tag v0.10.0 <full-main-commit-sha>
git push origin v0.10.0
```

Or manually dispatch from trusted `main`, providing the exact tag and commit:

```sh
gh workflow run release.yaml --ref main -f tag=v0.10.0 -f commit=<full-main-commit-sha>
```

Replace the placeholders before running commands. The workflow admits the commit and fails if manifests, tag target, CI status or archives disagree. A tag push racing its main Checks run can fail admission; rerun Release candidate after the exact main run finishes. A manual dispatch for an already published tag fails without changing the release.

If upload or GitHub release creation fails after the version tag exists, retain that tag and candidate provenance, correct the transport/configuration fault, and rerun the failed job. Do not move the tag to another commit or overwrite existing assets. If a release was partially created, inspect its assets and checksums under owner authorization before a specific repair; the automatic workflow deliberately has no clobber path.

## Install from npm

Since `0.6.0`, the four packages are published to npm with provenance by the
[Publish npm workflow](#npm-publication). A version is on npm only after its own Release
candidate and Publish npm runs succeed, so check that the version you want is listed by
`npm view @agent-teams/payments-core versions` first. Install one matching set:

```sh
pnpm add @agent-teams/payments-core@0.10.0 @agent-teams/payments-paddle@0.10.0 \
  @agent-teams/payments-postgres@0.10.0 pg@8.23.1
```

TypeScript hosts also add `@types/pg@8.20.0`, and `pg-boss@12.38.0` is only needed for its
worker transport. For Get Modular, add the SDK package and its exact peers:

```sh
pnpm add @agent-teams/payments-get-modular@0.10.0 \
  @get-modular/core@0.9.0 @get-modular/assembly@0.9.0 @get-modular/resources@0.3.0
```

Add `@get-modular/observation@0.3.0` for the optional `/observation` entrypoint. The SDK
packages depend on each other at exact versions, so upgrade them together; no overrides
are needed. If an earlier install used the tarball overrides below, remove those
`@agent-teams/payments-*` overrides first, or they keep pointing the internal dependencies
at the old tarballs. Use the GitHub prerelease tarballs below for a candidate before its
npm run, or to install exactly the bytes named by a release manifest.

## Verify and consume artifacts

Download the candidate assets, verify them in the same directory and inspect `release-manifest.json`:

```sh
gh release download v0.10.0 --repo agent-teams-ai/payments-sdk --dir ./payments-candidate
cd ./payments-candidate
sha256sum --check SHA256SUMS
cd ..
```

The manifest binds the tarball hashes to the exact reviewed commit and CI run. SHA-256 detects byte changes relative to that manifest; it is not a detached signing or npm provenance attestation. Obtain assets from the authoritative GitHub release and confirm the expected tag/commit and successful CI.

Install the matching package set from local tarballs. When installing from tarballs,
pnpm also needs explicit overrides for the SDK packages' transitive dependencies.
Adding all tarballs in one command does not make their internal versioned
dependencies resolve locally.

For a plain Paddle/PostgreSQL host, download the assets into
`payments-candidate` at the application workspace root. Merge these entries into
that workspace's `pnpm-workspace.yaml` (create the file if it does not exist):

```yaml
overrides:
  "@agent-teams/payments-core": file:./payments-candidate/agent-teams-payments-core-0.10.0.tgz
  "@agent-teams/payments-paddle": file:./payments-candidate/agent-teams-payments-paddle-0.10.0.tgz
  "@agent-teams/payments-postgres": file:./payments-candidate/agent-teams-payments-postgres-0.10.0.tgz
```

Keep existing workspace packages, overrides and other settings. These paths are
relative to that configuration file. Then install from the host application:

```sh
pnpm add ./payments-candidate/agent-teams-payments-core-0.10.0.tgz \
  ./payments-candidate/agent-teams-payments-paddle-0.10.0.tgz \
  ./payments-candidate/agent-teams-payments-postgres-0.10.0.tgz pg@8.23.1
```

For Get Modular, add this fourth entry under the same `overrides` mapping:

```yaml
"@agent-teams/payments-get-modular": file:./payments-candidate/agent-teams-payments-get-modular-0.10.0.tgz
```

The following pending examples target the intended Core/Assembly
`0.9.0`, Resources `0.3.0`, Conformance `0.7.0` and Observation `0.3.0` train.
The [current preparation record](../qualification/get-modular-0.9-preparation/README.md)
records the intended cohort and pending actual registry receipts. Fresh Linux
Node-floor/PostgreSQL qualification and exact-commit release gates remain required;
the October installed-consumer evidence belongs to its historical train.

Then install the matching SDK tarball and exact peers:

```sh
pnpm add ./payments-candidate/agent-teams-payments-get-modular-0.10.0.tgz \
  @get-modular/core@0.9.0 @get-modular/assembly@0.9.0 @get-modular/resources@0.3.0
```

Conformance `0.7.0` is development-only. Add `@get-modular/observation@0.3.0`
when using the optional `/observation` public entrypoint. The
[official artifact record](../qualification/observation/published-artifacts.json)
must bind their actual published registry identities before these examples are admitted. The repository's `test:packed` gate uses the same
explicit local-package overrides for strict isolated consumers, while
`test:observation` exercises the optional published integration.

For npm, use the matching four tarballs as direct dependencies and exact `$`
overrides for their internal edges when installing from tarballs. For a host using
the optional Get Modular observation entrypoint, merge the following into the
application's `package.json` after downloading the matching release assets:

```json
{
  "private": true,
  "type": "module",
  "dependencies": {
    "@agent-teams/payments-core": "file:./payments-candidate/agent-teams-payments-core-0.10.0.tgz",
    "@agent-teams/payments-paddle": "file:./payments-candidate/agent-teams-payments-paddle-0.10.0.tgz",
    "@agent-teams/payments-postgres": "file:./payments-candidate/agent-teams-payments-postgres-0.10.0.tgz",
    "@agent-teams/payments-get-modular": "file:./payments-candidate/agent-teams-payments-get-modular-0.10.0.tgz",
    "@get-modular/core": "0.9.0",
    "@get-modular/assembly": "0.9.0",
    "@get-modular/resources": "0.3.0",
    "@get-modular/observation": "0.3.0",
    "pg": "8.23.1"
  },
  "overrides": {
    "@agent-teams/payments-core": "$@agent-teams/payments-core",
    "@agent-teams/payments-paddle": "$@agent-teams/payments-paddle",
    "@agent-teams/payments-postgres": "$@agent-teams/payments-postgres",
    "@agent-teams/payments-get-modular": "$@agent-teams/payments-get-modular"
  }
}
```

Run `npm install --strict-peer-deps --ignore-scripts` and retain its generated
lockfile. A plain host can omit the Get Modular SDK dependency, its override and
the four Get Modular peers. Keep the application's own TypeScript/build setup;
Conformance is only needed for development tests that use it. The required
`test:packed:npm` gate installs with `--omit=dev --ignore-scripts`, compiles all
public exports with the complete strict profile in both resolver modes and runs
the PostgreSQL financial fixture. It verifies the original unpatched Drizzle
artifact and absence of MySQL. The maintainer pnpm patch is not an application
installation step.

The [getting-started guide](getting-started.md) and [adapter guides](../README.md#start-here) explain runtime configuration. Preserve installed versions and the source/CI manifest in deployment evidence. Complete the separate [deployment gates](qualification.md#deployment-and-credential-gates) before real financial/product effects.

## npm publication

The [Publish npm workflow](../.github/workflows/publish-npm.yaml) publishes the four archives of an existing GitHub prerelease to npm. It calls the organization's shared trusted publisher, `agent-teams-ai/.github/.github/workflows/npm-publish.yml`, pinned by commit. That workflow owns archive admission, registry writes, provenance and dist-tags; its contract is [npm publication through GitHub OIDC](https://github.com/agent-teams-ai/.github/blob/main/docs/npm-trusted-publishing.md). This repository stores no npm token. The first run, [49017831952](https://github.com/agent-teams-ai/payments-sdk/actions/runs/49017831952) on 2026-12-12, published `0.6.0` from `5bce7f26c7a24db3a4c1011b27d1ea5ec8334adb`, passed both registry consumers and moved `latest` to it. Run [49035899475](https://github.com/agent-teams-ai/payments-sdk/actions/runs/49035899475) published `0.7.0` from `b6eb7318fe9ea9dae87384a63fc715dcba68cc2b` the same way. npm is now the [default install route](#install-from-npm), and GitHub prerelease tarballs stay the verified candidate channel.

### Publish a release

1. Merge the versioned source, wait for its main-push Checks run, then run Release candidate for that exact commit. This creates the tag and the GitHub prerelease.
2. While that commit is still the head of `main`, dispatch:

   ```sh
   gh workflow run publish-npm.yaml --ref main -f tag=v<version>
   ```

   The shared publisher re-reads `main` before every registry write, including the final `latest` move, and stops once `main` has moved. Hold merges to `main` until the run has finished promotion. It admits stable `major.minor.patch` versions only.

The run has four jobs, each needing the previous one to succeed:

- **prepare** repeats the Release candidate admission for the current `main` commit: existing tag, successful Required checks and the unexpired `release-dry-run` artifact. It re-audits the archives, requires the published (not draft) GitHub prerelease to carry the same manifest and byte-identical archives, and writes `release.json` with Core first. It has no write permission.
- **publish** uploads each absent version once, with provenance, under the `candidate-run-<run id>` dist-tag and reads the bytes back from the registry.
- **consumer** installs those registry bytes on both supported Node versions in the same strict npm consumers that Checks runs on the packed archives, including the PostgreSQL financial oracle.
- **promote** moves `latest` to the version only after both consumers pass.

A failed or interrupted run keeps its evidence artifacts, including each consumer's reports. Artifact names include the run attempt, so recover with **Re-run all jobs**, not **Re-run failed jobs**, while the release commit is still the head of `main` and its `release-dry-run` artifact has not expired. A rerun attempt reconciles versions that already exist with identical bytes but never uploads an absent version; follow the recovery section of the shared contract for that case. If `main` moved after publish, the versions stay under their `candidate-run-<run id>` tag: an npm owner reconciles them by hand from the run's evidence. Never repack or bump a version to hide an uncertain write.

### One-time setup

npm can only attach a trusted publisher to a package that already exists. An owner of the `@agent-teams` npm organization, with two-factor authentication, does this once per package:

1. Reserve each name with an empty `0.0.0` placeholder under the `bootstrap` dist-tag, which other `@agent-teams` packages also carry:

   ```sh
   for name in core paddle postgres get-modular; do
     dir="$(mktemp -d)"
     printf '{"name":"@agent-teams/payments-%s","version":"0.0.0","description":"Name reservation for trusted publishing from agent-teams-ai/payments-sdk. Install a released version.","license":"Apache-2.0","repository":{"type":"git","url":"git+https://github.com/agent-teams-ai/payments-sdk.git","directory":"packages/payments-%s"}}\n' "$name" "$name" > "$dir/package.json"
     (cd "$dir" && npm publish --access public --tag bootstrap)
   done
   ```

   Until the first promotion, `latest` may point at the placeholder.

2. Create the repository's `npm` environment and restrict its deployments to the `main` branch before the first run.
3. In each package's npm settings, add a GitHub Actions trusted publisher: organization `agent-teams-ai`, repository `payments-sdk`, workflow `publish-npm.yaml`, environment `npm`. Explicitly allow both direct `npm publish` and `npm dist-tag`; promotion needs the second, and neither should be assumed on by default. A new configuration expires unless it completes a publish within two days, so run the first publication soon after.

This setup is complete for the four packages, and the first publication above confirmed it. Repeat it only when a new package joins the release set.
