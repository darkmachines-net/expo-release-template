# Expo releases: three fixed paths

[Development](.github/workflows/development.yml) prepares both phones on each protected default-branch push. [Release](.github/workflows/release.yml) handles manual beta and production distribution through a shared GCP backend, native builds and current-runtime OTA updates.

The complete toolkit requires Node 22.14+; CI uses Node 24 on Windows and Linux. The pure planning engine supports Node 20+ without dependencies. The only runtime package dependency is Ajv for configuration validation.

See [provider execution](src/README.md) for Cloud Run/Firebase deployment, workload identity, schema readiness, and disposable container initialization.

## Install and configure

Declare `@darkmachines-net/expo-release` as a development dependency with `git+https://github.com/darkmachines-net/expo-release-template.git#FULL_SHA` as its value. Replace `FULL_SHA` with a reviewed full commit SHA and use that same SHA in `darkmachines-net/expo-release-template/.github/workflows/release.yml@FULL_SHA`.

When upgrading from the former package scope, rename the dependency key and update toolkit imports in the same consumer change. Run `node scripts/sync-engine.mjs FULL_SHA CONSUMER...` from this repository to update consumer package and workflow pins and regenerate npm locks.

Pin the consumer’s `development.yml` and `release.yml` callers to the same toolkit revision as the package. Configure [consumer inputs and hooks](src/consumer/README.md) and follow [workflow setup](.github/workflows/README.md).

Use `npm run release -- validate` to check configuration. `npm run release -- plan --profile production` previews selection by reading GitHub history and EAS public environment values. It requires `gh` authentication and the pinned official EAS CLI on PATH. `--history CONTEXT.json` permits an offline preview with explicit `history` and `environments`. Planning never reserves versions or publishes anything.

Hosted jobs install EAS CLI **25.3.0** using the pinned official Expo GitHub Action. There is no custom installer, bundled EAS lockfile or private EAS API adapter. Ordinary Expo builds use `appVersionSource: remote` and `autoIncrement: true`. Follow [workflow setup](.github/workflows/README.md#set-up-a-consumer) to initialize counters and credentials before the first dispatch.

Use `node scripts/sync-engine.mjs FULL_SHA PATH_TO_APP [PATH_TO_OTHER_APP]` from this checkout to update both callers, dependencies and locks after the toolkit commit lands.

## Development, beta and production

Every push prepares Android and iOS concurrently using the existing backend. The workflow ends after preparation. Manual builds and [branch previews](src/consumer/README.md#development-previews) stay isolated.

Dispatch **Release** on protected master. Dispatch authorizes either distribution profile. The workflow records the operator, workflow and application commits and the beta run or override reason. Only a Terraform change requires a separate GitHub review.

| Input | Use |
| --- | --- |
| `profile` | `beta` by default, or `production` |
| `beta_run_id` | Numeric ID of one completed, successful beta run in this repository for normal production |
| `override_reason` | Document why production must bypass beta, leaving the run ID blank |
| `rebuild` | Request compatible native builds |

Beta and overrides require a successful automatic Dev run for **both platforms at the exact dispatch SHA**. Later merges cannot change that source or its eligibility, including on retries. Beta accepts neither production input.

Normal production uses the selected beta’s application source, with workflow execution and destinations anchored to the dispatch commit. [Admission](src/admission.mjs) verifies run identity, toolkit, configuration, plan, provider receipts and live backend compatibility. Release another beta or use a documented override if the shared infrastructure or server inputs have changed. Production builds use production OTA channels because the channel is embedded in the binary. Public rollout and store review stay with the providers.

## Selection and versions

| Work | Mobile version | Action |
| --- | --- | --- |
| Native fingerprint changed, including first cutover | Next major | Build every enabled platform; runtime is the new major |
| Compatible rebuild requested or a required submission is missing | Next minor | Build binaries and publish OTA for the same runtime |
| JS/assets changed with compatible native inputs | Next patch | OTA for affected platforms |
| No relevant application changes | Unchanged | No application release work |

There is one mobile semantic version across platforms. Expo runtime is an explicit string such as `"2"`. Binaries 2.0.0 and 2.1.0 can receive bundle version 2.1.1 when their native compatibility is unchanged. Installed binaries keep their original binary version; OTA metadata carries the newer bundle release version. A changed fingerprint always starts a new major. OTA never backports to a different runtime.

Successful builds establish native compatibility. For profiles with `submit: true`, each target also needs a successful submission from the same run and build commit as its latest successful build. If any submission is missing, a fresh dispatch builds and submits all targets with a new version, even when the source is unchanged. This can repeat a sibling target's successful delivery. Use a job retry to finish the original release with its existing artifacts. Profiles with `submit: false` finish native delivery at build success.

The server has an independent patch version and one confirmed deployment baseline shared across profiles. Git input sets retain binary changes, deletions, lockfiles and shared packages. Baselines belong to each successful target, independent of the overall workflow conclusion. Calibrate additionally deploys its diagnostic server metadata when producing a new native version. When a compatible rebuild includes an OTA, only confirmed OTA publication advances its bundle baseline.

The workflow stamps a detached child commit of the selected source and reserves annotated tags under `expo-release/v3/`. Failed reservations consume their versions. GitHub job retries reuse the same plan and versions, restore completed artifacts and skip confirmed provider operations. Failed or interrupted operations do not block a fresh dispatch or require manual cleanup; only confirmed successes advance baselines. A lost provider acknowledgement can therefore cause redundant work in a later release. The workflow never changes the default branch or opens a version PR. Calibrate's one exception reserves an odd phone/even watch build-number pair above all prior reservations and the verified seed floor.

## Execution and trust

The shared configuration can require [Terraform planning and reviewed apply](src/README.md#terraform-before-delivery) before deployment or client publication. This checks the target environment on every configured delivery, even when application inputs are unchanged.

The server path builds and smoke-tests a Linux amd64 archive without registry credentials. A separate publisher verifies the artifact and records the registry digest for [GCP deployment](src/README.md#application-deployment).

Selected server deployment precedes native delivery. Ordinary apps use EAS Build, followed by EAS Submit when configured. Internal distribution finishes with EAS Build. Calibrate keeps its paired Gradle builder and signing/artifact checks, then submits the resulting phone and watch bundles in order through EAS. Store review and promotions remain in provider tooling.

OTA export runs without publishing credentials. A separate protected publisher verifies the exact exported bytes and uses `eas update --skip-bundler`. On a new major, embedded bundles establish compatibility; no update is sent to the previous runtime. A compatible rebuild can publish OTA once native build evidence exists without waiting for store review.

Signing, publication and deployment use separate jobs. Privileged publishers use inert temporary EAS projects and never run consumer scripts. Source checks, Docker builds and OTA exports receive no publishing credentials. EAS cloud build's authenticated source evaluation is its explicit exception. Artifacts must match the current run, source, toolkit, plan, destination and file digests; local and imported receipts are unsupported.

## Maintenance

Run `npm run check` for documentation lint plus selection, reservations, preparation, trust boundaries, provider contracts, workflow ordering and installation checks. `npm run lint` checks file overviews and JSDoc descriptions on named functions/methods, including public APIs; `npm test` runs the behavioral suite. Tests never dispatch a live release. Keep authored shared implementation plus consumer integration below 3,000 physical lines; report tests, documentation, generated locks and existing application build tools separately.

Keep documentation with the code it describes, in file/function comments or the owning module's README. Update it with behavior changes and link to its owner rather than duplicating contracts. See [workflow operations](.github/workflows/README.md#immutable-evidence-and-job-retries) for evidence, retry and fresh-release behavior.
