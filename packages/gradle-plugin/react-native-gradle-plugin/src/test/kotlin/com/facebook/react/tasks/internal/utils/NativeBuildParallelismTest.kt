/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.tasks.internal.utils

import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

class NativeBuildParallelismTest {
  @Test
  fun leavesUnconstrainedBuildsAlone() {
    val args = mutableListOf("-DANDROID_STL=c++_shared")
    args.limitNativeBuildParallelism(8, 8, null)
    args.limitNativeBuildParallelism(16, 8, null)
    assertThat(args).containsExactly("-DANDROID_STL=c++_shared")
  }

  @Test
  fun sharesOnePoolBetweenCompilationAndLinking() {
    val args = mutableListOf<String>()
    repeat(2) { args.limitNativeBuildParallelism(2, 8, null) }
    assertThat(args)
        .containsExactly(
            "-DCMAKE_JOB_POOLS=react_native=2",
            "-DCMAKE_JOB_POOL_COMPILE=react_native",
            "-DCMAKE_JOB_POOL_LINK=react_native",
            "-DCMAKE_SHARED_LINKER_FLAGS=-Wl,--threads=2",
        )
  }

  @Test
  fun preservesCustomPoolsAndLinkerFlags() {
    val original = listOf("-DCMAKE_JOB_POOLS=existing=1", "-DCMAKE_SHARED_LINKER_FLAGS=-v")
    val args = original.toMutableList()
    args.limitNativeBuildParallelism(2, 8, null)
    assertThat(args).isEqualTo(original)
  }

  @Test
  fun leavesEnvironmentLinkerFlagsInEffect() {
    val args = mutableListOf<String>()
    args.limitNativeBuildParallelism(1, 8, "-Wl,--gc-sections")
    assertThat(args).contains("-DCMAKE_JOB_POOLS=react_native=1")
    assertThat(args.none { it.startsWith("-DCMAKE_SHARED_LINKER_FLAGS") }).isTrue()
  }
}
