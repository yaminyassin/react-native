/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.tasks.internal.utils

/**
 * AGP invokes Ninja directly, bypassing Gradle's worker pool. Give compile and link rules the same
 * pool so they share the limit. LLD and its ThinLTO backend also start their own threads.
 */
fun MutableList<String>.limitNativeBuildParallelism(
    maxWorkers: Int,
    processors: Int = Runtime.getRuntime().availableProcessors(),
    linkerFlags: String? = System.getenv("LDFLAGS"),
) {
  // Leave the default CMake arguments and existing build directories unchanged.
  if (maxWorkers >= processors) {
    return
  }
  if (none { it.startsWith("-DCMAKE_JOB_POOL") }) {
    add("-DCMAKE_JOB_POOLS=react_native=$maxWorkers")
    add("-DCMAKE_JOB_POOL_COMPILE=react_native")
    add("-DCMAKE_JOB_POOL_LINK=react_native")
  }
  if (linkerFlags.isNullOrBlank() && none { it.startsWith("-DCMAKE_SHARED_LINKER_FLAGS") }) {
    add("-DCMAKE_SHARED_LINKER_FLAGS=-Wl,--threads=$maxWorkers")
  }
}
