/** @file Admit manual releases using immutable dispatch identities and verified GitHub evidence. */
import { assert, operationsFor } from './engine.mjs';
import { receipt } from './github.mjs';
import { verifyPlan } from './consumer/config.mjs';
import { git } from './io.mjs';

/** Capture explicit operator choices once. A production override still needs the exact automatic Dev run. */
export function dispatch(identity, env) {
  const profile = env.RELEASE_PROFILE, betaRun = env.RELEASE_BETA_RUN || '', overrideReason = (env.RELEASE_OVERRIDE || '').trim();
  assert(profile === 'beta' ? !betaRun && !overrideReason : profile === 'production'
    && (betaRun ? /^[1-9]\d*$/.test(betaRun) && !overrideReason : !!overrideReason),
  'Beta accepts no source selector. Production needs either a completed beta run ID or an override reason.');
  return { ...identity, workflowSource: identity.source, actor: env.GITHUB_ACTOR, profile, betaRun, overrideReason };
}

/** Require a successful run of the expected caller and pinned toolkit, including both automatic platform inspections. */
export async function admit(client, config, request, history, root) {
  const { betaRun, repository, toolkit, source } = request, branch = config.defaultBranch;
  const name = betaRun ? 'release' : 'development';
  const run = betaRun ? await client.api('GET', 'actions/runs/' + betaRun)
    : (await client.api('GET', 'actions/workflows/development.yml/runs?event=push&status=success&branch='
      + encodeURIComponent(branch) + '&head_sha=' + source)).workflow_runs[0];
  assert(run?.conclusion === 'success' && run.status === 'completed' && run.repository.full_name === repository
    && run.head_branch === branch && run.path === '.github/workflows/' + name + '.yml'
    && run.referenced_workflows?.some(w => w.sha === toolkit && w.path === 'darkmachines-net/expo-release-template/' + run.path + '@' + toolkit)
    && (betaRun ? String(run.id) === betaRun && run.event === 'workflow_dispatch' : run.event === 'push' && run.head_sha === source),
  'Missing successful ' + name + ' run for this repository, source and toolkit. See https://github.com/' + repository + '/actions/workflows/' + name + '.yml');
  const { jobs } = await client.api('GET', 'actions/runs/' + run.id + '/jobs?per_page=100');
  if (!betaRun) {
    for (const platform of ['android', 'ios']) assert(jobs.some(j => j.name.endsWith('/ Inspect ' + platform) && j.conclusion === 'success'),
      'Automatic Dev preparation incomplete for ' + platform);
    return request;
  }
  const release = await client.api('GET', 'releases/tags/expo-release/v3/run/' + betaRun);
  const beta = await client.readEvidence(release.id, 'plan.json');
  verifyPlan(beta, config, { repository, toolkit, source: run.head_sha, workflowSource: run.head_sha, run: betaRun, profile: 'beta' });
  assert(!beta.betaRun && !beta.overrideReason && /^[a-f0-9]{40}$/.test(beta.build) && /^[a-f0-9]{40}$/.test(beta.source) && beta.terraform === !!config.terraform
    && JSON.stringify(operationsFor(config, beta)) === JSON.stringify(beta.operations), 'Incomplete beta operation list.');
  for (const key of beta.operations) {
    const operation = key.slice(5);
    if (operation === 'apply/terraform' && jobs.some(j => j.name.endsWith('/ terraform-apply') && j.conclusion === 'skipped')
      && jobs.some(j => j.name.endsWith('/ terraform-plan') && j.conclusion === 'success')) continue;
    assert(await receipt(client, beta, operation), 'Missing confirmed beta receipt for ' + operation);
  }
  assert(!config.server || history.deployed?.input === beta.observation.server, 'Shared server changed. Release a fresh beta or override from master.');
  // A successful beta already verified the then-live state, even when its plan needed no apply.
  if (config.terraform && history.applied && history.applied.source !== beta.priorApply) {
    assert(git(root, ['rev-parse', history.applied.source + ':' + config.terraform.directory])
      === git(root, ['rev-parse', beta.source + ':' + config.terraform.directory]), 'Shared Terraform inputs changed. Release a fresh beta or override from master.');
  }
  return { ...request, source: beta.source, testedFamily: beta.observation.family };
}
