/** @file Select releases from shared server evidence and per-profile build, submission and OTA successes. */

/** Require a release invariant before returning a decision. */
export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Parse the stable numeric versions used by this deliberately small release contract. */
export function versionParts(version) {
  assert(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version), `Invalid release version: ${version}`);
  const parts = version.split('.').map(Number);
  assert(parts.every(Number.isSafeInteger), 'Release version exceeds the safe integer range.');
  return parts;
}

/** Compare stable versions numerically rather than lexically. */
export function compareVersions(left, right) {
  const a = versionParts(left), b = versionParts(right);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Allocate the next major, minor, or patch; failed reservations remain in the input floor. */
export function increment(version, kind) {
  const [major, minor, patch] = versionParts(version);
  const next = kind === 'major' ? [major + 1, 0, 0] : kind === 'minor' ? [major, minor + 1, 0] : [major, minor, patch + 1];
  versionParts(next.join('.'));
  return next.join('.');
}

/** Allocate Calibrate's next odd phone/even watch pair above every reserved or seeded code. */
export function nextPair(floor) {
  assert(Number.isSafeInteger(floor) && floor >= 0 && floor < 2100000000 - 2, 'Invalid Android build-number floor.');
  const phone = floor % 2 ? floor + 2 : floor + 1;
  return [phone, phone + 1];
}

/**
 * Select three fixed paths from successful target baselines and immutable reservations.
 * A repository has one mobile version; profiles retain their own delivery baselines.
 * The latest reserved family sets the runtime. Confirmed builds determine OTA compatibility.
 * Store profiles also need a confirmed submission of each target's latest build to skip native delivery.
 * Failed or unacknowledged operations never prevent a fresh release from being selected.
 * Configured Terraform checks live drift on every delivery without forcing application version bumps.
 */
export function selectRelease(config, profile, observation, history = {}, rebuild = false) {
  assert(config.profiles[profile], 'Unknown release profile.');
  const baselines = history.baselines ?? {};
  /** Keep the higher configured or previously reserved version, including failed reservations. */
  const floor = (kind, configured) => [configured, history[kind]?.version ?? configured].sort(compareVersions).at(-1);
  const mobileFloor = config.mobile && floor('mobile', config.mobile.versionFloor);
  const serverFloor = config.server && floor('server', config.server.versionFloor);
  const breaking = !!config.mobile && (!history.mobile || history.mobile.family !== observation.family);
  const runtime = config.mobile ? String(versionParts(breaking ? increment(mobileFloor, 'major') : mobileFloor)[0]) : null;
  const compatible = !breaking && config.mobile?.targets.every(target => {
    const previous = baselines[`${profile}/build/${target.id}`];
    return previous?.runtime === runtime && previous.fingerprint === observation.fingerprints[profile][target.platform];
  });
  // Job retries share a run and build commit. An older submission on the same runtime cannot cover a newer build.
  const submitted = !config.profiles[profile].submit || config.mobile?.targets.every(target => {
    const build = baselines[`${profile}/build/${target.id}`], submission = baselines[`${profile}/submit/${target.id}`];
    return build?.run && build.build && submission?.run === build.run && submission.build === build.build;
  });
  const native = !!config.mobile && (rebuild || !compatible || !submitted);
  const changedPlatforms = config.mobile?.platforms.filter(platform =>
    baselines[`${profile}/js/${platform}`]?.input !== observation.js[platform]) ?? [];
  const mobileChanged = native || changedPlatforms.length > 0;
  const bump = !mobileChanged ? null : breaking ? 'major' : native ? 'minor' : 'patch';
  const mobileVersion = config.mobile ? (bump ? increment(mobileFloor, bump) : mobileFloor) : null;
  const ota = compatible
    ? config.mobile.platforms.filter(platform => native || changedPlatforms.includes(platform)) : [];
  const server = !!config.server && ((history.deployed ?? baselines[`${profile}/deploy/server`])?.input !== observation.server
    || (native && config.server.metadataOnNative === true));
  const terraform = !!config.terraform;
  const pair = native && config.mobile.pairCodeFloor !== undefined
    ? nextPair(Math.max(config.mobile.pairCodeFloor, history.mobile?.pairCodeFloor ?? 0)) : null;
  const plan = { format: 3, profile, server, native, ota, bump, runtime, pair, terraform,
    versions: { server: server ? increment(serverFloor, 'patch') : serverFloor ?? null, mobile: mobileVersion },
    observation, noop: !server && !mobileChanged && !terraform,
  };
  return { ...plan, operations: operationsFor(config, plan) };
}

/** Enumerate required provider operations for selection and independent beta receipt verification. */
export function operationsFor(config, { profile, server, native, ota, terraform }) {
  return [
    ...(terraform ? ['apply/terraform'] : []),
    ...(server ? ['publish/server', 'deploy/server'] : []),
    ...(native ? config.mobile.targets.flatMap(t => [`build/${t.id}`, ...(config.profiles[profile].submit ? [`submit/${t.id}`] : [])]) : []),
    ...ota.map(platform => `ota/${platform}`),
  ].map(key => `${profile}/${key}`);
}

/** Reject a publication that tries to reuse a runtime for different native compatibility. */
export function assertCompatible(expected, actual) {
  assert(expected.runtime === actual.runtime && expected.fingerprint === actual.fingerprint,
    'OTA runtime or native compatibility changed after planning.');
}
