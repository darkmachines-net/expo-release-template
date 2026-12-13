/** @file Provide release fixtures with matching build and submission records and isolated consumer repositories. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { configured } from '../src/consumer/config.mjs';
import { selectRelease } from '../src/engine.mjs';

/** Return an ordinary two-platform Expo application with an optional server. */
export function config() {
  return configured({ schemaVersion: 3, repository: 'owner/app', defaultBranch: 'main', install: [], metadataFiles: ['app.json'],
    deployEnvironment: 'server', profiles: { production: { environment: 'production', approvalEnvironment: 'production', channel: 'production', easProfile: 'production', submit: true, publicEnvironment: {} } },
    mobile: { directory: '.', versionFloor: '0.9.9', projectId: '12345678-1234-1234-1234-123456789012', owner: 'owner', slug: 'app', inputs: ['app', 'package-lock.json'],
      targets: ['android', 'ios'].map(platform => ({ id: platform, platform, applicationId: 'app.example.mobile' })) },
    server: { versionFloor: '1.2.3', inputs: ['server'], image: 'ghcr.io/owner/app', dockerfile: 'Dockerfile',
      smoke: { port: 8080, healthPath: '/health' }, deployment: { provider: 'gcp', project: 'example-project', region: 'us-central1', api: 'example-api', worker: 'example-worker', migrationJob: 'example-migrate', hostingSite: 'example-project', registry: 'us-central1-docker.pkg.dev/example-project/application/server', origin: 'https://example.app' } } });
}

/** Produce independent native and bundle input identities. */
export function observation() {
  return { server: 'server-A', js: { android: 'js-A', ios: 'js-A' }, family: 'family-A',
    fingerprints: { production: { android: 'a'.repeat(40), ios: 'b'.repeat(40) } } };
}

/** Model a fully submitted production release, including distinct targets that share one platform. */
export function history(targets = config().mobile.targets) {
  const value = { mobile: { version: '1.0.0', family: 'family-A' }, server: { version: '1.2.4' }, baselines: {} };
  value.baselines['production/deploy/server'] = { input: 'server-A' };
  for (const { id, platform } of targets) {
    const binary = { run: '123', build: 'b'.repeat(40), runtime: '1', fingerprint: observation().fingerprints.production[platform] };
    value.baselines[`production/build/${id}`] = binary;
    value.baselines[`production/submit/${id}`] = { ...binary };
    value.baselines[`production/js/${platform}`] = { input: 'js-A' };
  }
  return value;
}

/** Bind a pure selection to a hosted run and immutable commits. */
export function plan(overrides = {}) {
  const value = config();
  return { ...selectRelease(value, 'production', observation(), {}, false), config: value, environments: { production: {} },
    repository: value.repository, workflowSource: 'a'.repeat(40), betaRun: '', overrideReason: 'fixture', source: 'a'.repeat(40), build: 'b'.repeat(40), toolkit: 'c'.repeat(40), run: '123',
    submitProfiles: { production: { android: { track: 'internal' }, ios: { ascAppId: '12345' } } }, ...overrides };
}

/** Allocate an isolated temporary directory cleaned after the test. */
export function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-release-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Create a disposable Git repository suitable for binary/deletion and build-commit tests. */
export function repository(t) {
  const root = temporary(t);
  /** Run Git in this disposable checkout and return trimmed stdout. */
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  git(['init', '-q']); git(['config', 'user.name', 'Test']); git(['config', 'user.email', 'test@example.invalid']);
  return { root, git,
    /** Save a source input with portable parent directory creation. */
    save(file, value) { const target = path.join(root, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, value); },
    /** Commit exactly the fixture files currently present. */
    commit() { git(['add', '-A']); git(['commit', '-qm', 'fixture']); return git(['rev-parse', 'HEAD']); } };
}

/** Split enriched fixture data into the public consumer contract and the EAS build profiles it references. */
export function writeFixture(root, config) {
  const value = structuredClone(config), build = {}, local = value.mobile?.pairCodeFloor !== undefined;
  if (value.mobile) delete value.mobile.platforms;
  for (const [name, spec] of Object.entries({ ...value.profiles, development: value.development })) {
    if (!spec) continue;
    const dev = name === 'development';
    build[name] = { environment: spec.environment, env: spec.publicEnvironment, autoIncrement: !local && !dev,
      ...(dev ? { developmentClient: true, distribution: 'internal' } : { channel: spec.channel }) };
    for (const key of ['easProfile', 'environment', 'publicEnvironment']) delete spec[key];
    if (!dev) delete spec.channel;
  }
  fs.writeFileSync(path.join(root, 'eas.json'), JSON.stringify({ cli: { appVersionSource: local ? 'local' : 'remote' }, build, submit: value.destinations }));
  delete value.destinations;
  fs.writeFileSync(path.join(root, 'release.config.json'), JSON.stringify(value));
}
