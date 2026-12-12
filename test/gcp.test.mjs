/** @file Test no-store headers, API-only and paired GCP rollout, readiness identity, and failure gates without cloud or provider access. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deployGcp, gcpInputs, verifyRun, runtimeImage } from '../src/gcp.mjs';
import { plan } from './helpers.mjs';

/** Provide provider-shaped readback and command tracing for a complete gated deployment. */
function harness() {
  const release = plan(), digest = 'sha256:' + 'd'.repeat(64);
  const spec = { provider: 'gcp', noStoreApi: true, project: 'example-project', region: 'us-central1', api: 'example-api', worker: 'example-worker', migrationJob: 'example-migrate', hostingSite: 'example-project', registry: 'us-central1-docker.pkg.dev/example-project/application/server', origin: 'https://example.app' };
  const published = { image: release.config.server.image, digest, version: release.versions.server }, image = spec.registry + '@' + digest, calls = [], activated = new Set();
  /** Emulate only bounded provider readback; no commands are executed. */
  const execute = (binary, args, options) => {
    calls.push({ binary, args, options });
    if (args.includes('print-access-token')) return 'synthetic-token';
    if (binary === 'skopeo' && args[0] === 'inspect') return args.includes('--raw') ? JSON.stringify({ config: { digest } }) : digest;
    if (args[1] === 'services' && args[2] === 'update' && args.includes('--tag=release-' + release.run)) activated.add(args[3]);
    if (args[0] === 'run' && args[1] === 'services' && args[2] === 'describe') return JSON.stringify({ status: { latestReadyRevisionName: args[3] + (activated.has(args[3]) ? '-revision' : '-previous'), latestCreatedRevisionName: args[3] + '-revision', conditions: [{ type: 'Ready', status: 'True' }], traffic: [{ tag: 'release-' + release.run, revisionName: args[3] + '-revision', url: 'https://verified.run.app' }] } });
    if (args[1] === 'revisions') return JSON.stringify({ metadata: { name: args[3] }, status: { imageDigest: image } });
    if (args[1] === 'jobs' && args[2] === 'execute') return JSON.stringify({ metadata: { name: 'migration-execution' }, status: { conditions: [{ type: 'Completed', status: 'True' }] } });
    if (binary === 'firebase') {
      const config = JSON.parse(fs.readFileSync(args[args.indexOf('--config') + 1]));
      assert.deepEqual(config.hosting.headers, [{ source: '/api/**', headers: [{ key: 'Cache-Control', value: 'no-store' }] }]);
      assert.deepEqual(config.hosting.rewrites, [{ source: '**', run: { serviceId: spec.api, region: spec.region, pinTag: true } }]);
    }
    return '{}';
  };
  /** Assert that revision health uses only the staged service or declared public origin. */
  const fetcher = async url => { calls.push({ health: url }); return { ok: true, /** Return synthetic provider JSON. */ json: async () => ({ status: 'ok', version: release.versions.server, revision: spec.api + '-revision' }) }; };
  return { release, spec, published, calls, execute, fetcher, env: { GHCR_TOKEN: 'fixture', GITHUB_ACTOR: 'fixture' } };
}
test('migrates, verifies exact API/worker images and readiness, then publishes pinned Hosting', async () => {
  const h = harness(), result = await deployGcp(h.spec, h.published, h.release, h.env, h.execute, h.fetcher);
  assert.equal(result.healthy, true); assert.equal(result.migration, 'migration-execution');
  const migration = h.calls.findIndex(c => c.args?.includes('execute')), worker = h.calls.findIndex(c => c.args?.includes(h.spec.worker) && c.args.includes('update'));
  const staged = h.calls.findIndex(c => c.health?.startsWith('https://verified')), hosting = h.calls.findIndex(c => c.binary === 'firebase');
  assert.ok(migration < worker && worker < staged && staged < hosting);
  assert.ok(h.calls[worker].args.includes('--no-traffic'));
  const workerVerified = h.calls.findIndex(c => c.args?.[1] === 'revisions' && c.args[3] === h.spec.worker + '-revision');
  const workerTraffic = h.calls.findIndex(c => c.args?.includes(h.spec.worker) && c.args.includes('update-traffic'));
  assert.ok(worker < workerVerified && workerVerified < workerTraffic && workerTraffic < staged);
  assert.equal(h.calls.at(-1).health, h.spec.origin + '/api/ready');
  const auth = h.calls.find(c => c.binary === 'skopeo').args; assert.equal(fs.existsSync(auth[auth.indexOf('--authfile') + 1]), false);
});
test('verifies the platform digest selected from an immutable multi-platform index', () => {
  const image = 'registry.example/app@sha256:' + 'a'.repeat(64), digest = 'sha256:' + 'b'.repeat(64);
  const platform = { platform: { os: 'linux', architecture: 'amd64' }, digest };
  assert.equal(runtimeImage(image, { manifests: [platform, { platform: { os: 'unknown', architecture: 'unknown' } }] }), 'registry.example/app@' + digest);
  assert.throws(() => runtimeImage(image, { manifests: [platform, platform] }), /one linux/);
  assert.throws(() => runtimeImage(image, { manifests: [] }), /one linux/);
});

test('API-only deployments preserve migration ordering and strict readiness on a custom path', async () => {
  const h = harness();
  delete h.spec.worker;
  h.spec.readinessPath = '/api/v1/readyz';
  const result = await deployGcp(h.spec, h.published, h.release, h.env, h.execute, h.fetcher);
  assert.equal(Object.hasOwn(result, 'workerRevision'), false);
  const updates = h.calls.filter(c => c.args?.[1] === 'services' && c.args[2] === 'update');
  assert.deepEqual(updates.map(c => c.args[3]), [h.spec.api]);
  assert.ok(h.calls.findIndex(c => c.args?.includes('execute')) < h.calls.indexOf(updates[0]));
  assert.deepEqual(h.calls.filter(c => c.health).map(c => c.health), ['https://verified.run.app/api/v1/readyz', h.spec.origin + '/api/v1/readyz']);
});

test('custom readiness cannot relax revision identity or escape the selected origin', async () => {
  const h = harness();
  delete h.spec.worker;
  for (const readinessPath of ['//other.invalid', '/api/../admin', '/ready?bypass=1', 'https://other.invalid/ready', '']) {
    assert.throws(() => gcpInputs({ ...h.spec, readinessPath }, h.published, h.release), /readiness path/);
  }
  for (const worker of ['', null, false]) assert.throws(() => gcpInputs({ ...h.spec, worker }, h.published, h.release), /resource name/);
  await assert.rejects(deployGcp({ ...h.spec, readinessPath: '/api/v1/readyz' }, h.published, h.release, h.env, h.execute,
    async () => ({ ok: true, /** Simulate readiness from a stale revision. */ json: async () => ({ status: 'ok', version: h.release.versions.server, revision: 'stale' }) })), /deployment failed/);
  assert.ok(!h.calls.some(c => c.binary === 'firebase'));
});
test('rejects missing or mismatched publication receipts before any cloud operation', async () => {
  const h = harness();
  for (const invalid of [undefined, { ...h.published, image: 'ghcr.io/other/app' }, { ...h.published, version: '0.0.0' }, { ...h.published, digest: 'latest' }]) await assert.rejects(deployGcp(h.spec, invalid, h.release, h.env, h.execute, h.fetcher), /confirmed image/);
  assert.equal(h.calls.length, 0);
  assert.throws(() => gcpInputs({ ...h.spec, registry: 'evil.invalid/image' }, h.published, h.release), /Registry/);
});
test('failed migrations and readiness stop Hosting and retain no automatic database rollback', async () => {
  for (const fail of ['migration', 'readiness']) {
    const h = harness();
    await assert.rejects(deployGcp(h.spec, h.published, h.release, h.env, (binary, args, options) => {
      if (fail === 'migration' && args.includes('execute')) throw new Error('migration failed');
      return h.execute(binary, args, options);
    }, async url => { if (fail === 'readiness') return { ok: false, /** Return synthetic provider JSON. */ json: async () => ({}) }; return h.fetcher(url); }), /Native\/OTA delivery is blocked/);
    assert.ok(!h.calls.some(c => c.binary === 'firebase' || c.args?.includes('rollback')));
  }
});
test('rejects stale readiness and wrong revision digests', () => {
  const service = { status: { latestReadyRevisionName: 'new', latestCreatedRevisionName: 'new', conditions: [{ type: 'Ready', status: 'True' }] } };
  assert.throws(() => verifyRun(service, { metadata: { name: 'new' }, status: { imageDigest: 'wrong' } }, 'expected'), /different image/);
  assert.throws(() => verifyRun({ status: { ...service.status, latestReadyRevisionName: 'old' } }, {}, 'expected'), /not ready/);
});
