/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION")

package com.facebook.react.fabric

import android.os.Handler
import android.os.Looper
import android.os.MessageQueue
import com.facebook.react.ReactRootView
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactTestHelper
import com.facebook.react.bridge.RetryableMountingLayerException
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.fabric.mounting.MountItemDispatcher
import com.facebook.react.fabric.mounting.MountingManager
import com.facebook.react.fabric.mounting.SurfaceMountingManager
import com.facebook.react.fabric.mounting.mountitems.DispatchCommandMountItem
import com.facebook.react.fabric.mounting.mountitems.MountItem
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsDefaults
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.modules.core.ReactChoreographer
import com.facebook.react.uimanager.GuardedFrameCallback
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.ViewManagerRegistry
import com.facebook.react.views.view.ReactViewManager
import com.facebook.testutils.fakes.FakeBatchEventDispatchedListener
import com.facebook.testutils.shadows.ShadowFabricUIManagerBinding
import com.facebook.testutils.shadows.ShadowNativeLoader
import com.facebook.testutils.shadows.ShadowPerformanceTracer
import com.facebook.testutils.shadows.ShadowSoLoader
import kotlin.concurrent.thread
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.mock
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * Tests for `FabricUIManager.mountBeforeEvents`: before C++ sends the events of a commit, it asks
 * whether the commit is mounted, and the UI thread mounts it without waiting for the next frame.
 *
 * The Robolectric test thread is the UI thread. The mocked Choreographer never runs a frame, so
 * everything that is mounted without [runFrame] did not wait for one.
 */
@OptIn(UnstableReactNativeAPI::class)
@RunWith(RobolectricTestRunner::class)
@Config(
    shadows =
        [
            ShadowSoLoader::class,
            ShadowNativeLoader::class,
            ShadowPerformanceTracer::class,
            ShadowFabricUIManagerBinding::class,
        ],
)
class FabricUIManagerEarlyMountTest {

  private lateinit var underTest: FabricUIManager
  private lateinit var shadowBinding: ShadowFabricUIManagerBinding
  private var originalChoreographer: ReactChoreographer? = null
  private val log = mutableListOf<String>()

  @Before
  fun setup() {
    ReactNativeFeatureFlagsForTests.setUp()
    originalChoreographer = ReactChoreographer.overrideInstanceForTest(mock())
    underTest =
        FabricUIManager(
            ReactTestHelper.createTestReactApplicationContext(),
            ViewManagerRegistry(listOf<ViewManager<*, *>>(ReactViewManager())),
            FakeBatchEventDispatchedListener(),
        )
    val binding = FabricUIManagerBinding()
    shadowBinding = Shadow.extract(binding)
    underTest.setBinding(binding)
    underTest.onHostResume()
  }

  @After
  fun tearDown() {
    ReactChoreographer.overrideInstanceForTest(originalChoreographer)
    ReactNativeFeatureFlags.dangerouslyReset()
  }

  private val dispatcher: MountItemDispatcher
    get() = ReflectionHelpers.getField(underTest, "mMountItemDispatcher")

  /** What C++ calls on the JavaScript thread before it sends the events of a commit. */
  private fun canSendEvents(isFrame: Boolean = false): Boolean =
      ReflectionHelpers.callInstanceMethod(
          underTest,
          "mountBeforeEvents",
          ClassParameter.from(java.lang.Boolean.TYPE, isFrame),
          ClassParameter.from(Runnable::class.java, Runnable { log.add("mounted") }),
      )

  private fun commit(name: String, surfaceId: Int = SURFACE_ID, onMount: () -> Unit = {}) {
    dispatcher.addMountItem(
        object : MountItem {
          override fun execute(mountingManager: MountingManager) {
            log.add(name)
            onMount()
          }

          override fun getSurfaceId(): Int = surfaceId
        }
    )
  }

  private fun dispatchCommand(name: String, failsOnce: Boolean = false) {
    dispatcher.addViewCommandMountItem(
        object : DispatchCommandMountItem() {
          override fun execute(mountingManager: MountingManager) {
            log.add(name)
            if (failsOnce && getRetries() == 0) {
              throw RetryableMountingLayerException("The view is not mounted")
            }
          }

          override fun getSurfaceId(): Int = SURFACE_ID
        }
    )
  }

  private fun startSurface(surfaceId: Int, hasRootView: Boolean): SurfaceMountingManager {
    val reactContext: ReactApplicationContext =
        ReflectionHelpers.getField(underTest, "mReactApplicationContext")
    val context = ThemedReactContext(reactContext, reactContext, null, surfaceId)
    val mountingManager: MountingManager = ReflectionHelpers.getField(underTest, "mMountingManager")
    mountingManager.startSurface(
        surfaceId,
        context,
        if (hasRootView) ReactRootView(context) else null,
    )
    return mountingManager.getSurfaceManagerEnforced(surfaceId, "test")
  }

  private fun runMessages() = shadowOf(Looper.getMainLooper()).idle()

  private fun runFrame() {
    val frameCallback: GuardedFrameCallback =
        ReflectionHelpers.getField(underTest, "mDispatchUIFrameCallback")
    frameCallback.doFrame(System.nanoTime())
  }

  /** Until a scheduled layout pass has run, its barrier holds back all normal messages. */
  private fun withScheduledLayoutPass(block: () -> Unit) {
    val queue = Looper.getMainLooper().queue
    val barrier = MessageQueue::class.java.getMethod("postSyncBarrier").invoke(queue)
    try {
      block()
    } finally {
      MessageQueue::class.java.getMethod("removeSyncBarrier", Integer.TYPE).invoke(queue, barrier)
    }
  }

  @Test
  fun waitingCommit_isMountedBeforeTheNextFrame() {
    commit("commit")

    assertThat(canSendEvents()).isFalse()
    assertThat(log).isEmpty()

    runMessages()
    assertThat(log).containsExactly("commit", "mounted")
    assertThat(canSendEvents()).isTrue()
  }

  @Test
  fun waitingCommit_isMountedBeforeAScheduledLayoutPass() {
    withScheduledLayoutPass {
      Handler(Looper.getMainLooper()).post { log.add("normal message") }
      commit("commit")
      canSendEvents()
      runMessages()

      assertThat(log).containsExactly("commit", "mounted")
    }
  }

  @Test
  fun nothingToMount_sendsEventsWithoutAMessage() {
    assertThat(canSendEvents()).isTrue()

    runMessages()
    assertThat(log).isEmpty()
  }

  @Test
  fun commitsBeforeTheMessageRuns_areMountedTogether() {
    commit("first")
    canSendEvents()
    commit("second")
    canSendEvents()
    runMessages()

    assertThat(log).containsExactly("first", "second", "mounted")
  }

  @Test
  fun commitDuringTheMount_isMountedBeforeEventsAreSent() {
    commit("first", onMount = { commit("second") })
    canSendEvents()
    runMessages()
    assertThat(log).containsExactly("first", "mounted")

    assertThat(canSendEvents()).isFalse()
    runMessages()
    assertThat(log).containsExactly("first", "mounted", "second", "mounted")
    assertThat(canSendEvents()).isTrue()
  }

  @Test
  fun mountInProgress_isFinishedBeforeEventsAreSent() {
    // JavaScript asks while a frame is mounting.
    commit("commit", onMount = { log.add("can send events: ${canSendEvents()}") })
    runFrame()
    runMessages()

    assertThat(log).containsExactly("commit", "can send events: false", "mounted")
    assertThat(canSendEvents()).isTrue()
  }

  @Test
  fun earlyMount_isKnownToTheEventsItCreates() {
    fun logCaller(name: String) {
      val isEarlyMount: Boolean =
          ReflectionHelpers.callInstanceMethod(underTest, "isMountingBeforeFrame")
      log.add("$name: $isEarlyMount")
    }
    commit(
        "commit",
        onMount = {
          logCaller("early mount")
          thread { logCaller("other thread") }.join()
        },
    )
    canSendEvents()
    runMessages()
    logCaller("after the mount")
    commit("next", onMount = { logCaller("frame") })
    runFrame()

    assertThat(log)
        .containsExactly(
            "commit",
            "early mount: true",
            "other thread: false",
            "mounted",
            "after the mount: false",
            "next",
            "frame: false",
        )
  }

  @Test
  fun frameBetweenCommitAndMount_doesNotSendEvents() {
    commit("commit")

    assertThat(canSendEvents(isFrame = true)).isFalse()

    runMessages()
    assertThat(canSendEvents(isFrame = true)).isTrue()
  }

  @Test
  fun movedView_isAtItsNewPlaceBeforeEventsAreSent() {
    val surface = startSurface(SURFACE_ID, hasRootView = true)
    surface.createView("RCTView", VIEW_TAG, JavaOnlyMap.of(), null, null, true)
    surface.addViewAt(SURFACE_ID, VIEW_TAG, 0)
    val view = surface.getView(VIEW_TAG)
    commit("move", onMount = { surface.updateLayout(VIEW_TAG, SURFACE_ID, 0, 30, 40, 50, 1, 0) })

    // The UI thread is late, so a frame asks before the view has moved.
    assertThat(canSendEvents(isFrame = true)).isFalse()
    assertThat(view.top).isEqualTo(0)

    runMessages()
    assertThat(log).containsExactly("move", "mounted")
    assertThat(view.top).isEqualTo(30)
    assertThat(canSendEvents(isFrame = true)).isTrue()
  }

  @Test
  fun availableTransaction_isPulledBeforeTheNextFrame() {
    ReactNativeFeatureFlags.dangerouslyReset()
    ReactNativeFeatureFlags.override(
        object : ReactNativeFeatureFlagsDefaults() {
          override fun enableMountingCoordinatorPullModelAndroid(): Boolean = true
        },
    )
    dispatcher.addSurfaceIdToPull(SURFACE_ID)

    assertThat(canSendEvents()).isFalse()

    runMessages()
    assertThat(shadowBinding.pulledSurfaceIds).containsExactly(SURFACE_ID)
    assertThat(canSendEvents()).isTrue()
  }

  @Test
  fun surfaceWithoutRootView_doesNotHoldBackEvents() {
    startSurface(OTHER_SURFACE_ID, hasRootView = false)
    commit("waits for its root view", surfaceId = OTHER_SURFACE_ID)
    commit("commit")

    assertThat(canSendEvents()).isFalse()
    runMessages()
    assertThat(log).containsExactly("commit", "mounted")
    assertThat(canSendEvents()).isTrue()
  }

  @Test
  fun viewCommand_keepsItsFrameAndTheCommitsWithIt() {
    dispatchCommand("command")
    commit("commit")

    assertThat(canSendEvents()).isFalse()
    runMessages()
    assertThat(log).isEmpty()

    runFrame()
    assertThat(log).containsExactly("command", "commit")
    assertThat(canSendEvents()).isTrue()
  }

  @Test
  fun viewCommandBeforeTheMessageRuns_keepsItsFrame() {
    commit("commit")
    canSendEvents()
    dispatchCommand("command")
    runMessages()
    assertThat(log).isEmpty()

    runFrame()
    assertThat(log).containsExactly("command", "commit")
  }

  @Test
  fun viewCommandThatFailed_isTriedAgainWithTheNextFrame() {
    dispatchCommand("command", failsOnce = true)
    runFrame()
    assertThat(log).containsExactly("command")

    // It does not hold back events, but the next commit is mounted with it.
    assertThat(canSendEvents()).isTrue()
    commit("commit")
    assertThat(canSendEvents()).isFalse()
    runMessages()
    assertThat(log).containsExactly("command")

    runFrame()
    assertThat(log).containsExactly("command", "command", "commit")
  }

  @Test
  fun paused_leavesMountAndEventsToFrames() {
    commit("commit")
    canSendEvents()
    underTest.onHostPause()
    runMessages()

    assertThat(canSendEvents()).isFalse()
    assertThat(canSendEvents(isFrame = true)).isTrue()
    runMessages()
    assertThat(log).isEmpty()

    underTest.onHostResume()
    assertThat(canSendEvents()).isFalse()
    runMessages()
    assertThat(log).containsExactly("commit", "mounted")
  }

  @Test
  fun destroyed_mountsNothing() {
    commit("commit")
    canSendEvents()
    underTest.invalidate()
    runMessages()

    assertThat(canSendEvents()).isFalse()
    runMessages()
    assertThat(log).isEmpty()
  }

  @Test
  fun exceptionInTheMount_stopsMountingLikeInAFrame() {
    commit("broken", onMount = { throw IllegalArgumentException("broken") })
    canSendEvents()
    runMessages()

    commit("next")
    assertThat(canSendEvents()).isFalse()
    runMessages()
    runFrame()
    assertThat(log).containsExactly("broken")
  }

  @Test
  fun mountHooks_runAfterTheLayoutPass() {
    withScheduledLayoutPass {
      commit("commit")
      canSendEvents()
      runMessages()
      assertThat(log).containsExactly("commit", "mounted")
      assertThat(shadowBinding.reportedMountSurfaceIds).isEmpty()
    }

    runMessages()
    assertThat(shadowBinding.reportedMountSurfaceIds).containsExactly(SURFACE_ID)
  }

  private companion object {
    const val SURFACE_ID = 11
    const val OTHER_SURFACE_ID = 21
    const val VIEW_TAG = 2
  }
}
