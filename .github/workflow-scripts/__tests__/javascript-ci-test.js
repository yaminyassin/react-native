/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @noflow
 * @format
 */

const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');

function read(filename) {
  return YAML.parse(
    fs.readFileSync(path.join(__dirname, '../..', filename), 'utf8'),
  );
}

const {lint, test_js: matrix} = read('workflows/test-all.yml').jobs;
const action = read('actions/test-js/action.yml');
const run = action.runs.steps.find(step =>
  step.run?.includes('run-ci-javascript-tests.js'),
);
const caller = matrix.steps.find(
  step => step.uses === './.github/actions/test-js',
);

describe('JavaScript CI matrix', () => {
  it('only credits a required Flow check from a successful lint job', () => {
    expect(matrix.needs).toContain('lint');
    const flow = lint.steps.find(step => step.run === 'yarn flow-check');
    expect(flow).toBeDefined();
    expect(flow.if).toBeUndefined();
    expect(flow['continue-on-error']).toBeFalsy();
    expect(lint['continue-on-error']).toBeFalsy();
    expect(caller.with['flow-checked']).toBe(
      "${{ needs.lint.result == 'success' }}",
    );
    expect(action.inputs['flow-checked'].default).toBe('false');
    expect(run.env.REACT_NATIVE_CI_FLOW_CHECKED).toBe(
      '${{ inputs.flow-checked }}',
    );
  });

  it('preserves every other command and defaults to checking Flow', () => {
    function commands(checked) {
      const stdout = execFileSync(
        process.execPath,
        [
          path.resolve(
            __dirname,
            '../../../scripts/run-ci-javascript-tests.js',
          ),
          '--yarnBinary=echo',
          '--jestBinary=echo',
          '--maxWorkers=2',
        ],
        {
          encoding: 'utf8',
          env: {...process.env, REACT_NATIVE_CI_FLOW_CHECKED: checked},
        },
      );
      return stdout
        .split(/\r?\n/)
        .filter(line => line.startsWith('Executing:'));
    }

    const standalone = commands();
    const flow = 'Executing: echo run flow-check';
    expect(standalone).toContain(flow);
    expect(commands('false')).toEqual(standalone);
    expect(commands('true')).toEqual(standalone.filter(line => line !== flow));
  });

  it('uploads the Jest report under a separate name for each Node version', () => {
    const upload = action.runs.steps.find(
      step => step.uses === './.github/actions/upload-artifact',
    );
    expect(upload.with.path).toBe(run.env.JEST_JUNIT_OUTPUT_DIR);
    expect(caller.with['node-version']).toBe('${{ matrix.node-version }}');
    expect(upload.with.name).toContain('${{ inputs.node-version }}');
  });
});
