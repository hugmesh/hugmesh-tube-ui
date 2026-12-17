/**
 * GUARD TEST — the pen-test wiring in .gitlab-ci.yml (issue #1).
 *
 * WHY A TEST. `pentest:dast` is `allow_failure: true` BY POLICY, so the pipeline view
 * cannot tell "DAST ran and found nothing" from "DAST could not run at all". This repo
 * used to be the second kind: it extended `.pentest-dast-baseline` but vendored no
 * `tests/pentest`, so the job died at the harness lookup having scanned nothing. The fix
 * is to FETCH the harness from hugmesh-generator at CI time (the same ref the `include:`
 * pins, so template and harness stay in lockstep) — and the ways that fix quietly rots are
 * all edits to the job definition, none of which any other check in this repo can see:
 *
 *   * `extends:` REPLACES arrays. A bare `before_script:` that forgets
 *     `!reference [.pentest-dast-base, before_script]` silently drops the base's FATAL
 *     missing-harness check and the pinned nuclei install (`--nuclei` then self-skips).
 *   * the harness must be fetched BEFORE that reference, or the base's check inspects an
 *     empty directory and fails (or, reordered, passes against a stale one).
 *   * PENTEST_HARNESS_DIR must point at the fetched tree.
 *   * a literal git host instead of one derived from CI_REPOSITORY_URL breaks on the
 *     in-cluster GitLab and embeds a host in git.
 *   * restating `rules:` copies the template's arrays and silently drifts from them.
 *   * `needs: []` — otherwise a failed build:image (correctly not allow_failure) removes
 *     the whole pentest stage from the pipeline, silently.
 *   * dropping `allow_failure: true` would turn a finding into a red pipeline; it is
 *     deliberate policy, so it is pinned too.
 *
 * The checks run against the file on disk, and again against deliberately broken copies,
 * so a green tick proves they can fail. Comments are stripped first so a commented-out
 * line can never satisfy a check.
 *
 * Run: `npm run test:headers` (node --test, no dependencies).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CI = readFileSync(join(import.meta.dirname, '..', '.gitlab-ci.yml'), 'utf8');

/** Drop whole-line and trailing ` #` comments (none of the lines checked quote a `#`). */
function stripComments(src) {
  return src
    .split('\n')
    .map((l) => l.replace(/(^|\s)#.*$/, ''))
    .join('\n');
}

/** The body of a top-level job: everything after `name:` up to the next column-0 key. */
function jobBlock(src, name) {
  const lines = stripComments(src).split('\n');
  const start = lines.findIndex((l) => l === `${name}:`);
  if (start < 0) return null;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l)) break;
    body.push(l);
  }
  return body.join('\n');
}

/** Every reason the DAST wiring could not scan. Empty means structurally capable. */
function problems(src) {
  const out = [];
  const code = stripComments(src);
  if (!/^\s+- project: 'hugmesh\/hugmesh-generator'\s*$/m.test(code) ||
      !/^\s+file: '\/tests\/pentest\/ci\/pentest-stage\.gitlab-ci\.yml'\s*$/m.test(code)) {
    out.push('the pentest template is not included from hugmesh/hugmesh-generator');
  }
  const b = jobBlock(src, 'pentest:dast');
  if (b === null) return [...out, 'there is no pentest:dast job'];

  if (!/^\s+extends: \.pentest-dast-baseline\s*$/m.test(b)) out.push('does not extend .pentest-dast-baseline');
  if (!/^\s+allow_failure: true\s*$/m.test(b)) out.push('allow_failure: true is gone (deliberate policy)');
  if (!/^\s+needs: \[\]\s*$/m.test(b)) out.push('needs: [] is missing, so a failed build removes the scan');
  if (/^\s+rules:/m.test(b)) out.push('restates rules: instead of inheriting them');
  if (/when:\s*manual/.test(b)) out.push('the scan is manual instead of automatic');
  return [...out, ...fetchProblems(b)];
}

/**
 * Every way a job's harness fetch could fail to give the base before_script a harness.
 * Shared by pentest:dast and pentest:load, which fetch it the same way.
 */
function fetchProblems(b) {
  const out = [];
  if (!/^\s+PENTEST_HARNESS_DIR: "\$\{CI_PROJECT_DIR\}\/\.pentest-harness\/tests\/pentest"\s*$/m.test(b)) {
    out.push('PENTEST_HARNESS_DIR does not point at the fetched harness');
  }
  if (/https?:\/\//.test(b)) out.push('a literal git host is embedded instead of one derived from CI_REPOSITORY_URL');

  const bs = b.split('\n');
  const idx = (re) => bs.findIndex((l) => re.test(l));
  const clone = idx(/git clone .*hugmesh-generator/);
  const ref = idx(/^\s+- !reference \[\.pentest-dast-base, before_script\]\s*$/);
  const derive = idx(/CI_REPOSITORY_URL/);
  if (!/^\s+before_script:\s*$/m.test(b)) out.push('no before_script');
  if (clone < 0) out.push('never clones hugmesh-generator');
  if (derive < 0 || (clone >= 0 && derive > clone)) out.push('the org base is not derived from CI_REPOSITORY_URL before the clone');
  if (!/git clone --depth 1 --branch main /.test(b)) out.push('clone is not pinned to main, the ref the include pins');
  if (ref < 0) out.push('the base before_script is not spliced back with !reference (extends: replaces arrays)');
  if (clone >= 0 && ref >= 0 && ref < clone) out.push('the base before_script runs BEFORE the harness is fetched');
  return out;
}

test('the real .gitlab-ci.yml wires a pentest:dast that can actually scan', () => {
  assert.deepEqual(problems(CI), []);
});

/** Apply `edit` to the real file; assert the copy really changed and is now rejected. */
function mutationIsCaught(name, edit, expected) {
  test(`mutation caught: ${name}`, () => {
    const mutated = edit(CI);
    assert.notEqual(mutated, CI, 'the mutation did not change the file, so it proves nothing');
    const found = problems(mutated);
    assert.ok(found.some((p) => p.includes(expected)), `expected "${expected}" in ${JSON.stringify(found)}`);
  });
}

mutationIsCaught('drop the !reference splice', (s) =>
  s.replace(/^\s+- !reference \[\.pentest-dast-base, before_script\]\n/m, ''), '!reference');
mutationIsCaught('splice BEFORE the clone', (s) => {
  const ref = '    - !reference [.pentest-dast-base, before_script]\n';
  return s.replace(ref, '').replace(/^(  before_script:\n)(?=(?:.*\n)*?    - rm -rf "\$\{CI_PROJECT_DIR\}\/\.pentest-harness")/m, `$1${ref}`);
}, 'BEFORE the harness');
mutationIsCaught('point at the unfetched default dir', (s) =>
  s.replace(/PENTEST_HARNESS_DIR: "[^"]*"/, 'PENTEST_HARNESS_DIR: "tests/pentest"'), 'PENTEST_HARNESS_DIR');
mutationIsCaught('drop allow_failure', (s) =>
  s.replace(/(pentest:dast:[\s\S]*?)  allow_failure: true\n/, '$1'), 'allow_failure');
mutationIsCaught('drop needs: []', (s) =>
  s.replace(/(pentest:dast:[\s\S]*?)  needs: \[\]\n/, '$1'), 'needs: []');
mutationIsCaught('restate rules', (s) =>
  s.replace(/(pentest:dast:[\s\S]*?)(  before_script:)/, "$1  rules:\n    - if: '$CI_COMMIT_BRANCH'\n$2"), 'rules');
mutationIsCaught('literal git host', (s) =>
  s.replace(/"\$\{ORG_BASE\}\/hugmesh-generator\.git"/, '"https://github.com/hugmesh/hugmesh-generator.git"'), 'literal git host');
mutationIsCaught('stop cloning', (s) =>
  s.replace(/git clone --depth 1 --branch main/, 'echo'), 'never clones');
mutationIsCaught('drop the generator include', (s) =>
  s.replace("- project: 'hugmesh/hugmesh-generator'", "- project: 'hugmesh/other'"), 'not included');

/*
 * pentest:load (issue #25) — the opt-in k6 load / DoS-resilience leg.
 *
 * The template's `.pentest-load` also runs automatically on a schedule with
 * PENTEST_LOAD=1. Here it must be MANUAL ONLY and never automatic: a load run aims real
 * traffic at a deployed stack, so a person starts it on purpose. That is why this job
 * restates `rules:` (the opposite of pentest:dast, which must inherit them): the restated
 * rules drop the schedule leg. The ways it quietly rots are all edits to this block:
 *
 *   * the job is deleted, so the leg is simply gone again;
 *   * it stops extending `.pentest-load`;
 *   * a rule loses `when: manual`, or a schedule rule creeps back, so it runs on its own;
 *   * `rules:` is dropped, so the template's schedule leg is inherited;
 *   * `allow_failure: true` or `needs: []` go, as for pentest:dast;
 *   * the harness fetch breaks in any of the ways fetchProblems() checks.
 */
function loadProblems(src) {
  const b = jobBlock(src, 'pentest:load');
  if (b === null) return ['there is no pentest:load job'];
  const out = [];
  if (!/^\s+extends: \.pentest-load\s*$/m.test(b)) out.push('does not extend .pentest-load');
  if (!/^  allow_failure: true\s*$/m.test(b)) out.push('allow_failure: true is gone (deliberate policy)');
  if (!/^\s+needs: \[\]\s*$/m.test(b)) out.push('needs: [] is missing, so a failed build removes the leg');

  const lines = b.split('\n');
  const start = lines.findIndex((l) => /^  rules:\s*$/.test(l));
  if (start < 0) {
    out.push('no rules: of its own, so the template schedule leg would run it automatically');
  } else {
    const rules = [];
    for (const l of lines.slice(start + 1)) {
      if (/^  \S/.test(l)) break;
      if (/^    - /.test(l)) rules.push(l);
      else if (rules.length && l.trim()) rules[rules.length - 1] += `\n${l}`;
    }
    if (rules.length === 0) out.push('rules: is empty');
    for (const r of rules) {
      if (!/when:\s*manual/.test(r)) out.push(`a rule is not manual, so the leg could run automatically: ${r.trim()}`);
      if (/CI_PIPELINE_SOURCE|schedule/.test(r)) out.push('a schedule rule is back, so the leg could run automatically');
      if (!/\$PENTEST_LOAD == "1"/.test(r)) out.push('a rule no longer requires PENTEST_LOAD == "1" (the opt-in)');
    }
  }
  return [...out, ...fetchProblems(b)];
}

test('the real .gitlab-ci.yml wires a manual-only pentest:load', () => {
  assert.deepEqual(loadProblems(CI), []);
});

/** As mutationIsCaught, for edits that should break pentest:load. */
function loadMutationIsCaught(name, edit, expected) {
  test(`mutation caught (load): ${name}`, () => {
    const mutated = edit(CI);
    assert.notEqual(mutated, CI, 'the mutation did not change the file, so it proves nothing');
    const found = loadProblems(mutated);
    assert.ok(found.some((p) => p.includes(expected)), `expected "${expected}" in ${JSON.stringify(found)}`);
  });
}

/** Edit only the pentest:load block, so a mutation can never land in pentest:dast. */
function inLoad(s, edit) {
  const i = s.indexOf('\npentest:load:\n');
  assert.ok(i >= 0, 'pentest:load is missing from the real file');
  return s.slice(0, i) + edit(s.slice(i));
}

loadMutationIsCaught('delete the job', (s) => inLoad(s, () => '\n'), 'no pentest:load job');
loadMutationIsCaught('stop extending .pentest-load', (s) =>
  inLoad(s, (b) => b.replace('extends: .pentest-load', 'extends: .pentest-dast-base')), '.pentest-load');
loadMutationIsCaught('drop when: manual', (s) =>
  inLoad(s, (b) => b.replace(/^      when: manual\n/m, '')), 'not manual');
loadMutationIsCaught('add a schedule rule', (s) =>
  inLoad(s, (b) => b.replace(/^(  rules:\n)/m, `$1    - if: '$CI_PIPELINE_SOURCE == "schedule" && $PENTEST_LOAD == "1"'\n`)), 'automatically');
loadMutationIsCaught('drop rules: (inherit the schedule leg)', (s) =>
  inLoad(s, (b) => b.replace(/^  rules:\n(?:    .*\n)+/m, '')), 'no rules:');
loadMutationIsCaught('drop the PENTEST_LOAD opt-in', (s) =>
  inLoad(s, (b) => b.replace(`'$PENTEST_LOAD == "1"'`, `'$CI_COMMIT_BRANCH'`)), 'opt-in');
loadMutationIsCaught('drop allow_failure', (s) =>
  inLoad(s, (b) => b.replace(/^  allow_failure: true\n/m, '')), 'allow_failure');
loadMutationIsCaught('drop needs: []', (s) =>
  inLoad(s, (b) => b.replace(/^  needs: \[\]\n/m, '')), 'needs: []');
loadMutationIsCaught('point at the unfetched default dir', (s) =>
  inLoad(s, (b) => b.replace(/PENTEST_HARNESS_DIR: "[^"]*"/, 'PENTEST_HARNESS_DIR: "tests/pentest"')), 'PENTEST_HARNESS_DIR');
loadMutationIsCaught('drop the !reference splice', (s) =>
  inLoad(s, (b) => b.replace(/^\s+- !reference \[\.pentest-dast-base, before_script\]\n/m, '\n')), '!reference');
loadMutationIsCaught('stop cloning', (s) =>
  inLoad(s, (b) => b.replace(/git clone --depth 1 --branch main/, 'echo')), 'never clones');
