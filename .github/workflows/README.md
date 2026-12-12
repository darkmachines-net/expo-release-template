# Release workflow operations

Pin the two caller files `.github/workflows/development.yml` and `.github/workflows/release.yml` to the same package SHA. The [operator contract](../../README.md#development-beta-and-production) describes the Release inputs. Grant Release `actions: read` to verify automatic Dev or beta jobs alongside the required publication permissions.

## Set up a consumer

1. Choose a reviewed toolkit commit. Install the root package through a full-SHA Git dependency and pin the reusable workflow to that same SHA. Run [scripts/sync-engine.mjs](../../scripts/sync-engine.mjs) as described in the root README to update both pins and regenerate the npm lock. Install with `npm ci`.
2. Protect the default branch, the configured publication/signing/submission/deployment environments and the `expo-release/v3/**` tag namespace. Preserve application IDs, upload/signing keys, EAS projects, channels and deployment destinations.
3. Read existing metadata and provider high-water marks. Set `versionFloor` values at or above already used semantic versions so the next allocation is higher. Set Calibrate's `pairCodeFloor` at or above every used phone/watch code. For ordinary EAS builds, use `eas build:version:set` to initialize independent Android/iOS remote counters at or above the verified platform floors. Never reset a live counter downward.
4. Configure existing credentials through official EAS tools. For EAS Submit, configure the exact Android track or numeric iOS `ascAppId` and assign existing remote submission credentials. Do not generate replacement signing keys. Configure the command builder's signing inputs using [commandBuild](../../src/build.mjs).
5. Verify public EAS inputs and [GCP identities](../../src/README.md). Restrict publishing environments to trusted branches without application reviewers. Keep required reviewers on the Terraform apply environment.
6. Let the first push to the protected default branch prepare both platforms. Dispatch beta manually after testing. Only a successful beta under this contract can serve as a normal production source.

## Immutable evidence and job retries

After dispatch and version reservation, selected server builds, native builds and OTA exports run concurrently. Native build intents and confirmed build evidence do not wait for the server, so a server failure does not discard a completed client build. Store submission and OTA publication still wait for successful deployment when the plan selects a server change; when no server change is selected, skipped server jobs do not block client delivery. OTA publication also requires any selected native build evidence, but does not wait for store submission. Workflow runs remain serialized through delivery.

Configured [Terraform checks](../../src/README.md#terraform-before-delivery) run after reservation alongside builds. A changed plan waits for its separate infrastructure approval before apply; a no-change plan skips apply. Server deployment and client publication wait for this prerequisite independently of server selection. The linked provider contract owns environment, input, encrypted-plan and recovery setup.

Only current-format history is supported. Old plans, receipts, pending requests, signer histories and runtime baselines are not imported; existing legacy releases cannot be recovered through this toolkit.

Use GitHub's **Re-run failed jobs** after fixing credentials or another failure. Retries retain the original source, tagged build commit, plan, semantic versions and paired build-number reservation. Completed job artifacts are restored from the same run and never overwritten. An expired or missing artifact cannot replace a conflicting reservation or receipt; start a fresh dispatch if the original inputs are no longer available.

[perform](../../src/github.mjs) reads immutable provider evidence before a publication, submission or deployment. Confirmed operations are skipped, including a successful phone/Android submission when its watch/iOS sibling failed. A receipt saved before a failed deployment-status write repairs that status without another provider request. Only confirmed successes advance target baselines. Native recording/submission validates the available platform artifacts; an entirely missing build set fails explicitly. Paired command builds still require both artifacts.

[EAS cloud builds](../../src/eas.mjs) use the official build-list/view interfaces to reconnect to this run's accepted build. Pending builds resume waiting and finished builds are reused; failed or cancelled builds may be replaced with a new managed build number. Native compatibility remains independent of store submission.

EAS submissions of cloud builds also reconcile through official submit-list/view interfaces before another submission. A finished submission for the exact build and destination is reused even if its GitHub receipt was lost; a pending submission resumes waiting. Failed or cancelled submissions can be replaced. Command-built AAB uploads have no EAS build identity, so only their saved GitHub receipts prevent resubmission.

Each operation makes at most one provider write per workflow attempt. A later explicit retry can repeat other unconfirmed work; redundant delivery remains possible when no receipt or matching provider record survived. Missing evidence never counts as success, denied/read failures stop the job, and a successful deployment missing its receipt is rejected. Transient GitHub GET failures retry twice; there are no automatic write retries or recovery CLI. Repository serialization, protected environments, signing and artifact identity checks apply to every attempt.

A fresh dispatch remains available after failure without GitHub deployment cleanup or manual reconciliation. It selects work against each target's last confirmed success and allocates new versions; previous reservations remain consumed. Existing runs pin their original toolkit revision, so a newly merged retry fix only affects new dispatches.

## Development build and preview workflow

[Development](development.yml) fans out to [platform.yml](platform.yml) on pushes and honors one requested platform on manual previews. Platform artifacts, queues and retries are independent. It finishes without starting a release. See [development previews](../../src/consumer/README.md#development-previews).
