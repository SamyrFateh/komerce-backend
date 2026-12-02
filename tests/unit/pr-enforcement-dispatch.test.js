'use strict';

/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const enforcement = fs.readFileSync(path.join(ROOT, '.github/workflows/pr-enforcement.yml'), 'utf8');
const dispatcher = fs.readFileSync(path.join(ROOT, '.github/workflows/pr-enforcement-dispatch.yml'), 'utf8');

describe('PR enforcement trusted dispatch', () => {
  test('heavy enforcement supports trusted workflow dispatch', () => {
    expect(enforcement).toContain('workflow_dispatch:');
    expect(enforcement).toContain('pr_number:');
    expect(enforcement).toContain('head_sha:');
    expect(enforcement).toContain('base_sha:');
    expect(enforcement).toContain('head_ref:');
    expect(enforcement).toContain('base_ref:');
    expect(enforcement).toContain('statuses: write');
  });

  test('trusted pull_request_target is the unique PR entry point', () => {
    expect(enforcement).not.toMatch(/^\s{2}pull_request:/m);
    expect(enforcement).toContain('workflow_dispatch:');
    expect(dispatcher).toContain('pull_request_target:');
    expect(dispatcher).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(dispatcher).toContain('scripts/ci-dispatch-plan.js');
    expect(dispatcher).toContain('actions: write');
    expect(dispatcher).toContain('statuses: write');
    expect(dispatcher).toContain('cancel-in-progress: false');
    const plan = fs.readFileSync(path.join(ROOT, 'scripts/ci-dispatch-plan.js'), 'utf8');
    expect(plan).toContain("context: 'Required verdict'");
    expect(plan).toContain('/actions/workflows/pr-enforcement.yml/dispatches');
    expect(plan).not.toMatch(/graphql/i);
  });

  test('workflow dispatch certifies the exact supplied PR head and branch', () => {
    expect(enforcement).toContain('ref: ${{ inputs.head_sha || github.event.pull_request.head.sha }}');
    expect(enforcement).toContain('BASE_SHA: ${{ inputs.base_sha || github.event.pull_request.base.sha }}');
    expect(enforcement).toContain('HEAD_REF: ${{ inputs.head_ref || github.event.pull_request.head.ref }}');
    expect(enforcement).toContain('event=workflow_dispatch&branch=$BRANCH_ENCODED');
    expect(enforcement).toContain("context:'Required verdict'");
    expect(enforcement).toContain('/statuses/$HEAD_SHA');
  });

  test('same-head runs are never cancelled by the workflow concurrency group', () => {
    expect(enforcement).toMatch(/group: pr-enforcement-\$\{\{ inputs\.pr_number[^\n]*head_sha[^\n]*\}\}\n  cancel-in-progress: false/);
  });
});


test('draft to ready does not dispatch a second heavy certification; real changes still dispatch', () => {
  const types = dispatcher.match(/^\s+types:\s*\[([^\]]+)\]/m)[1].split(',').map(s=>s.trim());
  expect(types).toEqual(['opened','edited','synchronize','reopened']);
  expect(dispatcher).not.toContain('ready_for_review]');
  expect(dispatcher).not.toMatch(/github\.event\.pull_request\.draft\s*==\s*false/);
});
