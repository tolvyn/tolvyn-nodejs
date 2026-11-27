/**
 * Item SK, 27 Nov, the founder's decision on zizmor's adhoc-packages: the release workflow runs Node 24.22.3 exactly in
 * every job (nodejs.org/dist/index.json: it bundles npm 11.19.1), and nothing is installed in the publish job. A step
 * before `npm publish` stops the job unless `npm --version` is 11.5.1 or later, the first npm with trusted publishing,
 * compared as numbers: 11.10.0 is later than 11.5.1.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
const STEP = '      - name: npm is 11.5.1 or later (trusted publishing needs it), compared as numbers\n';
const publishJob = wf.slice(wf.indexOf('\n  publish:\n'));

// A check step's run: | block as the runner gets it, its indentation removed.
function checkScript(step: string = STEP): string {
  const at = wf.indexOf(step);
  if (at < 0) throw new Error(`the release workflow has no step ${step.trim()}`);
  const [shell, run, ...rest] = wf.slice(at + step.length).split('\n');
  if (shell !== '        shell: bash' || run !== '        run: |') throw new Error('the check is not a bash run: | block');
  const body: string[] = [];
  for (const l of rest) {
    if (!l.startsWith('          ')) break;
    body.push(l.slice(10));
  }
  return body.join('\n') + '\n';
}

// Runs the check as GitHub runs a bash step, with a stand-in npm that reports the given version.
function runCheck(version: string) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-npm-'));
  try {
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\n[ "$1" = --version ] && printf \'%s\\n\' "$FAKE_NPM_VERSION"\n', { mode: 0o755 });
    return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', checkScript()], {
      env: { PATH: `${bin}:${process.env.PATH}`, FAKE_NPM_VERSION: version },
      encoding: 'utf8',
    });
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

test('every setup-node step runs Node 24.22.3 exactly', () => {
  const setups = wf.match(/uses: actions\/setup-node@/g) ?? [];
  const versions = wf.match(/^\s*node-version:.*$/gm) ?? [];
  expect(setups.length).toBe(2);
  expect(versions.map((l) => l.trim())).toEqual(["node-version: '24.22.3'", "node-version: '24.22.3'"]);
});

test('the publish job installs nothing, and checks npm before it publishes', () => {
  expect(publishJob.length).toBeGreaterThan(0);
  expect(publishJob).not.toMatch(/\b(npm|pnpm|yarn)\s+(install|i|add|global)\b/);
  const check = publishJob.indexOf(STEP);
  const publish = publishJob.indexOf('run: npm publish ');
  expect(check).toBeGreaterThan(-1);
  expect(publish).toBeGreaterThan(check);
});

test.each([
  ['11.5.1', true],
  ['11.19.1', true],
  ['11.10.0', true],
  ['11.6.0', true],
  ['12.0.0', true],
  ['11.5.0', false],
  ['11.4.9', false],
  ['10.9.2', false],
  ['9.99.99', false],
])('npm %s: passes = %s', (version, passes) => {
  const r = runCheck(version);
  expect({ status: r.status === 0, out: r.stdout + r.stderr }).toEqual({
    status: passes,
    out: passes ? `npm ${version}\n` : `npm ${version} is older than 11.5.1, the first with trusted publishing\n`,
  });
});

test.each(['', 'eleven', '11.19', '11.19.1-pre'])('an npm version that cannot be read (%p) stops the job', (version) => {
  const r = runCheck(version);
  expect(r.status).not.toBe(0);
  expect(r.stdout).toBe(`npm's version cannot be read: '${version}'\n`);
});

/**
 * Item SK, 27 Nov: 1.0.15 was released with its CHANGELOG heading still "— unreleased". The release workflow's first
 * job stops unless the CHANGELOG's top heading is the tag's version with a date ("## 1.0.15 — 2026-11-27", or with a v),
 * before anything is built or published. These tests run that step's own script.
 */
const CHANGELOG_STEP = "      - name: The CHANGELOG's top heading is this tag's version, dated\n";

test('the CHANGELOG check is in the first job, before anything is built or published', () => {
  const at = wf.indexOf(CHANGELOG_STEP);
  expect(at).toBeGreaterThan(-1);
  expect(wf.indexOf('\n    needs:')).toBeGreaterThan(at);
});

test.each([
  ['## 1.3.2 — 2026-11-27', 'v1.3.2', true],
  ['## v1.3.2 — 2026-11-27', 'v1.3.2', true],
  ['## 1.3.2 — unreleased', 'v1.3.2', false],
  ['## 1.3.1 — 2026-11-27', 'v1.3.2', false],
  ['## 1.3.20 — 2026-11-27', 'v1.3.2', false],
  ['## 1.3.2 — 2026-11-27', 'v1.3.20', false],
  ['## 1.3.2', 'v1.3.2', false],
  ['## 1.3.2 — 2026-11-27 (draft)', 'v1.3.2', false],
  ['## 1.3.2 — 27 Nov 2026', 'v1.3.2', false],
  ['## 1.3.3 — unreleased\n\n## 1.3.2 — 2026-11-27', 'v1.3.2', false],
  ['', 'v1.3.2', false],
])('the release needs the tag\'s version dated at the top of the CHANGELOG: %p, tag %s, passes = %s', (top, tag, passes) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-changelog-'));
  try {
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), `# Changelog\n\n${top}\n\n- an entry\n`);
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', checkScript(CHANGELOG_STEP)], {
      cwd: dir,
      env: { PATH: process.env.PATH, GITHUB_REF_NAME: tag as string },
      encoding: 'utf8',
    });
    const first = (top as string).split('\n')[0];
    expect({ ok: r.status === 0, out: r.stdout + r.stderr }).toEqual({
      ok: passes,
      out: passes
        ? `CHANGELOG: ${first}\n`
        : `CHANGELOG.md's top heading must be '## <version> — YYYY-MM-DD' for ${tag}; it is '${first}'\n`,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
