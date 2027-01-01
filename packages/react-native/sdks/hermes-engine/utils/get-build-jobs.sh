#!/bin/bash
# Copyright (c) Meta Platforms, Inc. and affiliates.
#
# This source code is licensed under the MIT license found in the
# LICENSE file in the root directory of this source tree.

set -e

# Passing -j overrides CMake's environment default. Resolve the limit before
# the host compiler build clears the Xcode environment with env -i.
jobs=$(sysctl -n hw.ncpu)
limit=${CMAKE_BUILD_PARALLEL_LEVEL:-}
if [[ "$limit" =~ ^[1-9][0-9]*$ ]] && [ "$limit" -lt "$jobs" ]; then
  jobs=$limit
fi
printf '%s\n' "$jobs"
