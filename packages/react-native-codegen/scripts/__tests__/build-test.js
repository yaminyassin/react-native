/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @format
 * @noflow
 */

'use strict';

const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

it('builds JavaScript and skips fixtures under a hidden worktree parent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '.rn-codegen-'));
  try {
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.copyFileSync(
      path.join(__dirname, '../build.js'),
      path.join(root, 'scripts/build.js'),
    );
    fs.copyFileSync(
      path.join(__dirname, '../../build.prettierrc'),
      path.join(root, 'build.prettierrc'),
    );
    fs.mkdirSync(path.join(root, 'src/__tests__'), {recursive: true});
    fs.writeFileSync(path.join(root, 'src/__tests__/test.js'), 'ignored');
    fs.writeFileSync(
      path.join(root, 'src/example.js'),
      '// @flow\nmodule.exports=1',
    );
    fs.writeFileSync(path.join(root, 'src/asset.txt'), 'asset');

    execFileSync(process.execPath, ['scripts/build.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_PATH: require.resolve.paths('micromatch').join(path.delimiter),
      },
    });

    expect(fs.readdirSync(path.join(root, 'lib')).sort()).toEqual([
      'asset.txt',
      'example.js',
      'example.js.flow',
    ]);
    expect(
      fs.readFileSync(path.join(root, 'lib/example.js'), 'utf8'),
    ).toContain('module.exports = 1;');
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});
