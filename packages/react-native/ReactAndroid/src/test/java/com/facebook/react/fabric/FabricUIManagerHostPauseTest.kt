/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric

import android.app.Activity
import android.os.Looper
import android.view.Choreographer
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactTestHelper
import com.facebook.react.bridge.UIManager
import com.facebook.react.bridge.UIManagerListener
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.fabric.events.EventEmitterWrapper
import com.facebook.react.fabric.mounting.MountItemDispatcher
import com.facebook.react.fabric.mounting.MountingManager
import com.facebook.react.fabric.mounting.mountitems.DispatchCommandMountItem
import com.facebook.react.fabric.mounting.mountitems.MountItem
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsDefaults
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.modules.core.ReactChoreographer
import com.facebook.react.runtime.ReactHostImpl
import com.facebook.react.uimanager.ViewManagerRegistry
import com.facebook.react.uimanager.events.EventCategoryDef
import com.facebook.testutils.fakes.FakeBatchEventDispatchedListener
import com.facebook.testutils.shadows.ShadowFabricUIManagerBinding
import com.facebook.testutils.shadows.ShadowNativeLoader
import com.facebook.testutils.shadows.ShadowPerformanceTracer
import com.facebook.testutils.shadows.ShadowSoLoader
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.any
import org.mockito.kotlin.anyOrNull
import org.mockito.kotlin.doAnswer
import org.mockito.kotlin.doNothing
import org.mockito.kotlin.eq
import org.mockito.kotlin.mock
import org.mockito.kotlin.times
import org.mockito.kotlin.verify
import org.mockito.kotlin.whenever
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowLooper
import org.robolectric.util.ReflectionHelpers

/**
 * JavaScript may keep committing while the host is paused, when no frame runs. The tests run with
 * the frame callback that is always armed, and with the one that may be disarmed at idle.
 *
 * The test thread is the UI thread, so items come from a background thread like the commits of
 * JavaScript. The tests run the frames and the tasks of the main looper themselves.
 */
@OptIn(UnstableReactNativeAPI::class)
@RunWith(ParameterizedRobolectricTestRunner::class)
@Config(
    shadows =
        [
            ShadowSoLoader::class,
            ShadowNativeLoader::class,
            ShadowPerformanceTracer::class,
            ShadowFabricUIManagerBinding::class,
        ],
)
class FabricUIManagerHostPauseTest(private val disableIdleFrameCallbackRearm: Boolean) {

  private val activity: Activity = mock()
  private lateinit var reactContext: ReactApplicationContext
  private lateinit var underTest: FabricUIManager
  private lateinit var shadowBinding: ShadowFabricUIManagerBinding
  private var originalChoreographer: ReactChoreographer? = null
  private var armedFrameCallback: Choreographer.FrameCallback? = null
  private var dispatchCount = 0
  private val log = mutableListOf<String>()

  private val mainLooper: ShadowLooper
    get() = shadowOf(Looper.getMainLooper())

  private val dispatcher: MountItemDispatcher
    get() = ReflectionHelpers.getField(underTest, "mMountItemDispatcher")

  @Before
  fun setUp() {
    ReactNativeFeatureFlagsForTests.setUp()
    ReactNativeFeatureFlags.dangerouslyReset()
    ReactNativeFeatureFlags.override(
        object : ReactNativeFeatureFlagsDefaults() {
          override fun disableIdleMountItemFrameCallbackRearmAndroid(): Boolean =
              disableIdleFrameCallbackRearm

          override fun enableFabricCommitBranchingMergeOnMainThread(): Boolean = true
        },
    )
    originalChoreographer = ReactChoreographer.overrideInstanceForTest(fakeChoreographer())

    reactContext = ReactTestHelper.createTestReactApplicationContext()
    underTest =
        FabricUIManager(
            reactContext,
            ViewManagerRegistry(emptyList()),
            FakeBatchEventDispatchedListener(),
        )
    // It needs the queues of a React instance to resume.
    reactContext.removeLifecycleEventListener(underTest.eventDispatcher as LifecycleEventListener)
    val binding = FabricUIManagerBinding()
    shadowBinding = Shadow.extract(binding)
    underTest.setBinding(binding)
    underTest.addUIManagerEventListener(
        object : UIManagerListener {
          override fun willDispatchViewUpdates(uiManager: UIManager) = Unit

          override fun willMountItems(uiManager: UIManager) = Unit

          override fun didMountItems(uiManager: UIManager) = Unit

          override fun didDispatchMountItems(uiManager: UIManager) {
            dispatchCount++
          }

          override fun didScheduleMountItems(uiManager: UIManager) = Unit
        }
    )
    mainLooper.idle()
  }

  @After
  fun tearDown() {
    ReactChoreographer.overrideInstanceForTest(originalChoreographer)
    ReactNativeFeatureFlags.dangerouslyReset()
  }

  @Test
  fun itemsQueuedWhilePaused_areMountedByOneTask() {
    reactContext.onHostResume(activity)
    reactContext.onHostPause()

    onBackgroundThread { repeat(100) { scheduleMountItem(mountItem("$it")) } }
    assertThat(log).isEmpty()
    mainLooper.idle()

    assertThat(log).isEqualTo(List(100) { "$it" })
    assertThat(dispatchCount).isEqualTo(1)
    assertThat(armedFrameCallback).isNull()
    assertThat(shadowBinding.cxxAnimationFrameCount).isEqualTo(0)
  }

  @Test
  fun itemsQueuedBeforeThePause_areMounted() {
    reactContext.onHostResume(activity)
    onBackgroundThread { scheduleMountItem(mountItem("before the pause")) }

    reactContext.onHostPause()
    mainLooper.idle()

    assertThat(log).containsExactly("before the pause")
  }

  @Test
  fun pauseWithoutQueuedItems_schedulesNoTask() {
    reactContext.onHostResume(activity)
    mainLooper.idle()

    reactContext.onHostPause()

    assertThat(mainLooper.isIdle).isTrue()
    assertThat(armedFrameCallback).isNull()
  }

  @Test
  fun itemsKeepTheirOrder_acrossPauseAndResume() {
    reactContext.onHostResume(activity)
    onBackgroundThread { scheduleMountItem(mountItem("resumed 1")) }
    reactContext.onHostPause()
    onBackgroundThread { scheduleMountItem(mountItem("paused 1")) }
    reactContext.onHostResume(activity)
    onBackgroundThread { scheduleMountItem(mountItem("resumed 2")) }

    // The task of the pause leaves the items to the frame of the resume.
    mainLooper.idle()
    assertThat(log).isEmpty()
    runFrame()
    assertThat(log).containsExactly("resumed 1", "paused 1", "resumed 2")

    reactContext.onHostPause()
    onBackgroundThread { scheduleMountItem(mountItem("paused 2")) }
    mainLooper.idle()
    assertThat(log).containsExactly("resumed 1", "paused 1", "resumed 2", "paused 2")
  }

  @Test
  fun commandsAndPreallocations_runBeforeTheMountItems() {
    reactContext.onHostResume(activity)
    reactContext.onHostPause()

    onBackgroundThread {
      dispatcher.addMountItem(mountItem("mount 1"))
      dispatcher.addPreAllocateMountItem(mountItem("preallocate"))
      dispatcher.addViewCommandMountItem(command("command"))
      dispatcher.addMountItem(mountItem("mount 2"))
    }
    mainLooper.idle()

    assertThat(log)
        .containsExactlyInAnyOrder("preallocate", "command", "mount 1", "mount 2")
        .containsSubsequence("preallocate", "mount 1", "mount 2")
        .containsSubsequence("command", "mount 1", "mount 2")
  }

  @Test
  fun preallocationsThatRunOutOfTime_continueInTheNextTask() {
    reactContext.onHostResume(activity)
    reactContext.onHostPause()

    onBackgroundThread {
      repeat(4) { dispatcher.addPreAllocateMountItem(mountItem("$it") { Thread.sleep(5) }) }
    }
    mainLooper.idle()

    assertThat(log).containsExactly("0", "1", "2", "3")
  }

  @Test
  fun itemQueuedWhileTheTaskRuns_isMounted() {
    reactContext.onHostResume(activity)
    reactContext.onHostPause()

    onBackgroundThread {
      scheduleMountItem(
          mountItem("first") { onBackgroundThread { scheduleMountItem(mountItem("second")) } }
      )
    }
    mainLooper.idle()

    assertThat(log).containsExactly("first", "second")
  }

  @Test
  fun failingItem_disablesMountingLikeInAFrame() {
    val reactHost: ReactHostImpl = ReflectionHelpers.getField(reactContext, "reactHost")
    doNothing().whenever(reactHost).handleHostException(any())
    reactContext.onHostResume(activity)
    reactContext.onHostPause()

    onBackgroundThread {
      scheduleMountItem(mountItem("failing") { error("expected") })
      scheduleMountItem(mountItem("after"))
    }
    mainLooper.idle()
    verify(reactHost).handleHostException(any())

    onBackgroundThread { scheduleMountItem(mountItem("later")) }
    assertThat(mainLooper.isIdle).isTrue()
    assertThat(log).containsExactly("failing")
  }

  @Test
  fun nothingIsMountedAfterInvalidate() {
    reactContext.onHostResume(activity)
    onBackgroundThread { scheduleMountItem(mountItem("before the pause")) }
    reactContext.onHostPause()

    underTest.invalidate()
    mainLooper.idle()
    onBackgroundThread { scheduleMountItem(mountItem("after")) }

    assertThat(mainLooper.isIdle).isTrue()
    assertThat(log).isEmpty()
  }

  @Test
  fun invalidateWhileResumed_schedulesNoTaskForQueuedItems() {
    reactContext.onHostResume(activity)
    mainLooper.idle()
    onBackgroundThread { scheduleMountItem(mountItem("item")) }
    mainLooper.idle()

    underTest.invalidate()

    mainLooper.idle()
    assertThat(log).isEmpty()
    assertThat(dispatchCount).isEqualTo(0)
  }

  @Test
  fun itemsQueuedBeforeTheFirstResume_waitForIt() {
    onBackgroundThread { scheduleMountItem(mountItem("item")) }
    mainLooper.idle()
    assertThat(log).isEmpty()

    reactContext.onHostResume(activity)
    runFrame()

    assertThat(log).containsExactly("item")
  }

  @Test
  fun itemsQueuedAfterTheActivityIsDestroyed_waitForTheNextResume() {
    reactContext.onHostResume(activity)
    reactContext.onHostPause()
    onBackgroundThread { scheduleMountItem(mountItem("paused")) }
    mainLooper.idle()

    reactContext.onHostDestroy()
    onBackgroundThread { repeat(3) { scheduleMountItem(mountItem("$it")) } }
    assertThat(mainLooper.isIdle).isTrue()
    assertThat(log).containsExactly("paused")

    reactContext.onHostResume(activity)
    runFrame()
    assertThat(log).containsExactly("paused", "0", "1", "2")
  }

  @Test
  fun taskPostedBeforeTheActivityIsDestroyed_mountsNothing() {
    reactContext.onHostResume(activity)
    reactContext.onHostPause()
    onBackgroundThread { scheduleMountItem(mountItem("item")) }

    reactContext.onHostDestroy()
    mainLooper.idle()
    assertThat(log).isEmpty()

    reactContext.onHostResume(activity)
    runFrame()
    assertThat(log).containsExactly("item")
  }

  @Test
  fun pauseWithoutAnActivity_mountsNothing() {
    reactContext.onHostResume(null)
    onBackgroundThread { scheduleMountItem(mountItem("resumed")) }
    reactContext.onHostPause()
    onBackgroundThread { scheduleMountItem(mountItem("paused")) }
    mainLooper.idle()
    assertThat(log).isEmpty()

    reactContext.onHostResume(activity)
    runFrame()
    assertThat(log).containsExactly("resumed", "paused")
  }

  @Test
  fun synchronousEvents_areDeduplicatedOnlyWithinATask() {
    val eventEmitter: EventEmitterWrapper = mock()
    val mountingManager: MountingManager = mock()
    whenever(mountingManager.getEventEmitter(SURFACE_ID, 10)).thenReturn(eventEmitter)
    ReflectionHelpers.setField(underTest, "mMountingManager", mountingManager)
    reactContext.onHostResume(activity)
    reactContext.onHostPause()

    repeat(2) {
      onBackgroundThread {
        scheduleMountItem(mountItem("item") { repeat(2) { receiveSynchronousEvent(10) } })
      }
      mainLooper.idle()
    }

    verify(eventEmitter, times(2)).dispatchEventSynchronously(eq("topChange"), anyOrNull(), any())
  }

  @Test
  fun reactRevisionMergesWhilePaused_run() {
    reactContext.onHostResume(activity)
    onBackgroundThread { scheduleReactRevisionMerge(1) }
    reactContext.onHostPause()
    mainLooper.idle()
    assertThat(shadowBinding.mergedSurfaceIds).containsExactly(1)

    onBackgroundThread { scheduleReactRevisionMerge(2) }
    mainLooper.idle()
    assertThat(shadowBinding.mergedSurfaceIds).containsExactly(1, 2)
  }

  private fun fakeChoreographer(): ReactChoreographer {
    val choreographer: ReactChoreographer = mock()
    doAnswer { armedFrameCallback = it.getArgument(1) }
        .whenever(choreographer)
        .postFrameCallback(eq(ReactChoreographer.CallbackType.DISPATCH_UI), any())
    doAnswer { armedFrameCallback = null }
        .whenever(choreographer)
        .removeFrameCallback(eq(ReactChoreographer.CallbackType.DISPATCH_UI), anyOrNull())
    return choreographer
  }

  private fun runFrame() {
    val frameCallback = checkNotNull(armedFrameCallback)
    armedFrameCallback = null
    frameCallback.doFrame(System.nanoTime())
  }

  private fun onBackgroundThread(block: () -> Unit) {
    var error: Throwable? = null
    val thread = Thread {
      try {
        block()
      } catch (t: Throwable) {
        error = t
      }
    }
    thread.start()
    thread.join()
    error?.let { throw it }
  }

  /** Called from C++ for every commit. */
  private fun scheduleMountItem(mountItem: MountItem) {
    val method =
        FabricUIManager::class.java.declaredMethods.single { it.name == "scheduleMountItem" }
    method.isAccessible = true
    method.invoke(underTest, mountItem, 0, 0L, 0L, 0L, 0L, 0L, 0L, 0L, 0, false)
  }

  private fun receiveSynchronousEvent(reactTag: Int) {
    underTest.receiveEvent(
        SURFACE_ID,
        reactTag,
        "topChange",
        true,
        null,
        EventCategoryDef.CONTINUOUS,
        true,
        0L,
    )
  }

  /** Called from C++ for every commit when commits are merged on the UI thread. */
  private fun scheduleReactRevisionMerge(surfaceId: Int) {
    val method =
        FabricUIManager::class.java.getDeclaredMethod("scheduleReactRevisionMerge", Integer.TYPE)
    method.isAccessible = true
    method.invoke(underTest, surfaceId)
  }

  private fun mountItem(name: String, onExecute: () -> Unit = {}) =
      object : MountItem {
        override fun execute(mountingManager: MountingManager) {
          log.add(name)
          onExecute()
        }

        override fun getSurfaceId(): Int = SURFACE_ID
      }

  private fun command(name: String) =
      object : DispatchCommandMountItem() {
        override fun execute(mountingManager: MountingManager) {
          log.add(name)
        }

        override fun getSurfaceId(): Int = SURFACE_ID
      }

  private companion object {
    private const val SURFACE_ID = 11

    @JvmStatic
    @ParameterizedRobolectricTestRunner.Parameters(name = "disableIdleFrameCallbackRearm={0}")
    fun parameters(): List<Array<Boolean>> = listOf(arrayOf(false), arrayOf(true))
  }
}
