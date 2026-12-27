/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The deprecated APIs exercised here remain public and required by this Robolectric setup.
@file:Suppress("DEPRECATION")

package com.facebook.react.views.scroll

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Build
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.AnimationUtils
import android.widget.EdgeEffect
import android.widget.FrameLayout
import com.facebook.react.bridge.ReactTestHelper.createTestReactApplicationContext
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.uimanager.DisplayMetricsHolder
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.EventDispatcher
import com.facebook.react.views.scroll.ScrollEventType.BEGIN_DRAG
import com.facebook.react.views.scroll.ScrollEventType.END_DRAG
import com.facebook.react.views.scroll.ScrollEventType.MOMENTUM_BEGIN
import com.facebook.react.views.scroll.ScrollEventType.MOMENTUM_END
import com.facebook.react.views.scroll.ScrollEventType.SCROLL
import com.facebook.soloader.SoLoader
import com.facebook.testutils.shadows.ShadowSoLoader
import java.time.Duration
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Assume.assumeFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.MockedStatic
import org.mockito.Mockito.mockStatic
import org.mockito.kotlin.any
import org.mockito.kotlin.mock
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.LooperMode
import org.robolectric.shadows.ShadowChoreographer

/** Verifies when a scroll that goes on after the finger has left the screen ends. */
@SuppressLint("DeprecatedClass", "DeprecatedMethod")
@RunWith(ParameterizedRobolectricTestRunner::class)
@Config(
    sdk = [34],
    shadows =
        [ShadowSoLoader::class, ReactScrollViewMomentumEndTest.ShadowStretchEdgeEffect::class],
)
@LooperMode(LooperMode.Mode.PAUSED)
class ReactScrollViewMomentumEndTest(private val kind: String) {

  /** Robolectric turns every edge effect off; a device stretches the edge a fling runs into. */
  @Implements(EdgeEffect::class)
  class ShadowStretchEdgeEffect {
    @Implementation(minSdk = Build.VERSION_CODES.S)
    fun getCurrentEdgeEffectBehavior(): Int = EDGE_EFFECT_TYPE_STRETCH

    @Implementation
    fun onAbsorb(velocity: Int) {
      absorbedFlings++
    }
  }

  private data class Event(val type: ScrollEventType?, val position: Int, val frame: Int)

  private lateinit var themedContext: ThemedReactContext
  private lateinit var uiManagerHelperMock: MockedStatic<UIManagerHelper>
  private lateinit var activityController: ActivityController<Activity>
  private lateinit var root: TestRoot
  private lateinit var view: ViewGroup
  private lateinit var abortAnimation: () -> Unit
  private lateinit var smoothScrollTo: (Int) -> Unit
  private lateinit var setSnapInterval: (Int) -> Unit
  private lateinit var setPagingEnabled: (Boolean) -> Unit
  private val events = mutableListOf<Event>()
  private var onEvent: (Event) -> Unit = {}
  private var frame = 0
  private var lastMovement = 0
  private val isHorizontal = kind == "horizontal"
  private val position: Int
    get() = if (isHorizontal) view.scrollX else view.scrollY

  private val listener =
      object : ReactScrollViewHelper.ScrollListener {
        override fun onScroll(
            scrollView: ViewGroup?,
            scrollEventType: ScrollEventType?,
            xVelocity: Float,
            yVelocity: Float,
        ) {
          if (scrollView !== view) return
          val event = Event(scrollEventType, position, frame)
          events.add(event)
          onEvent(event)
        }

        override fun onLayout(scrollView: ViewGroup?) = Unit
      }

  @Before
  fun setup() {
    ReactNativeFeatureFlagsForTests.setUp()
    SoLoader.setInTestMode()
    val context = createTestReactApplicationContext()
    themedContext = ThemedReactContext(context, context, null, -1)
    DisplayMetricsHolder.setScreenDisplayMetrics(DisplayMetrics())
    uiManagerHelperMock = mockStatic(UIManagerHelper::class.java)
    uiManagerHelperMock
        .`when`<EventDispatcher?> { UIManagerHelper.getEventDispatcher(any()) }
        .thenReturn(mock())
    ShadowChoreographer.setPaused(true)
    ShadowChoreographer.setFrameDelay(FRAME)
    absorbedFlings = 0
    // Each test starts at an earlier time than the last one ended, but within a frame the animation
    // clock never goes back. Reading it outside of a frame sets it to the current time.
    AnimationUtils.currentAnimationTimeMillis()

    view =
        when (kind) {
          "vertical" ->
              ReactScrollView(themedContext).also {
                it.setSendMomentumEvents(true)
                abortAnimation = it::abortAnimation
                smoothScrollTo = { y -> it.reactSmoothScrollTo(0, y) }
                setSnapInterval = it::setSnapInterval
                setPagingEnabled = it::setPagingEnabled
              }
          "horizontal" ->
              ReactHorizontalScrollView(themedContext).also {
                it.setSendMomentumEvents(true)
                abortAnimation = it::abortAnimation
                smoothScrollTo = { x -> it.reactSmoothScrollTo(x, 0) }
                setSnapInterval = it::setSnapInterval
                setPagingEnabled = it::setPagingEnabled
              }
          else ->
              ReactNestedScrollView(themedContext).also {
                it.setSendMomentumEvents(true)
                abortAnimation = it::abortAnimation
                smoothScrollTo = { y -> it.reactSmoothScrollTo(0, y) }
                setSnapInterval = it::setSnapInterval
                setPagingEnabled = it::setPagingEnabled
              }
        }
    val content = View(themedContext).apply { isClickable = true }
    view.addView(content)
    root = TestRoot(themedContext).also { it.addView(view, VIEWPORT_SIZE, VIEWPORT_SIZE) }
    activityController = Robolectric.buildActivity(Activity::class.java).setup()
    activityController.get().setContentView(root)
    content.layout(
        0,
        0,
        if (isHorizontal) CONTENT_SIZE else VIEWPORT_SIZE,
        if (isHorizontal) VIEWPORT_SIZE else CONTENT_SIZE,
    )
    runFrames(1)
    assertThat(view.width to view.height).isEqualTo(VIEWPORT_SIZE to VIEWPORT_SIZE)
    ReactScrollViewHelper.addScrollListener(listener)
  }

  @After
  fun teardown() {
    activityController.pause().stop().destroy()
    ReactScrollViewHelper.removeScrollListener(listener)
    uiManagerHelperMock.close()
    DisplayMetricsHolder.setScreenDisplayMetrics(null)
  }

  @Test
  fun flingEndsRightAfterItsLastMovement() {
    assumeStopsWhereItsScrollerDoes()
    drag(-FAST)
    runFrames()

    assertMomentumEndedOnce()
    assertThat(position).isBetween(1, MAX_POSITION - 1)
    assertEndFollowsLastMovement()
  }

  @Test
  fun flingIntoTheEndEdgeEndsRightAfterItsLastMovementAndStretchesTheEdge() {
    assumeStopsWhereItsScrollerDoes()
    scrollTo(MAX_POSITION - VIEWPORT_SIZE)
    drag(-FAST)
    runFrames()

    assertMomentumEndedOnce()
    assertThat(position).isEqualTo(MAX_POSITION)
    assertThat(absorbedFlings).isEqualTo(1)
    assertEndFollowsLastMovement()
  }

  @Test
  fun flingIntoTheStartEdgeEndsRightAfterItsLastMovementAndStretchesTheEdge() {
    assumeStopsWhereItsScrollerDoes()
    scrollTo(VIEWPORT_SIZE)
    drag(FAST)
    runFrames()

    assertMomentumEndedOnce()
    assertThat(position).isEqualTo(0)
    assertThat(absorbedFlings).isEqualTo(1)
    assertEndFollowsLastMovement()
  }

  @Test
  fun snapEndsRightAfterItsLastMovement() {
    assumeStopsWhereItsScrollerDoes()
    setPagingEnabled(true)
    setSnapInterval(SNAP_INTERVAL)
    drag(-FAST)
    runFrames()

    assertMomentumEndedOnce()
    assertThat(position).isGreaterThan(0)
    assertThat(position % SNAP_INTERVAL).isEqualTo(0)
    assertEndFollowsLastMovement(PROMPT_SNAP_FRAMES)
  }

  @Test
  fun snapThatFollowsAFlingComesBeforeTheEnd() {
    assumeStopsWhereItsScrollerDoes()
    setPagingEnabled(true)
    setSnapInterval(SNAP_INTERVAL)
    drag(-FAST)
    runFrames(10)
    setSnapInterval(OTHER_SNAP_INTERVAL)
    runFrames()

    assertMomentumEndedOnce()
    assertThat(position).isGreaterThan(0)
    assertThat(position % OTHER_SNAP_INTERVAL).isEqualTo(0)
  }

  @Test
  fun tapRightAfterAFlingIsNotTakenForADrag() {
    onEvent = { event -> if (event.type == MOMENTUM_END) tap() }
    repeatWithDifferentFlings { speed ->
      drag(speed)
      runFrames()

      assertMomentumEndedOnce()
    }
  }

  @Test
  fun swipeRightAfterAFlingHasItsOwnBeginAndEnd() {
    assumeStopsWhereItsScrollerDoes()
    repeatWithDifferentFlings { speed ->
      drag(speed)
      runFramesUntilAtRest()
      runFrames(PROMPT_FRAMES)
      drag(speed)
      runFrames()

      assertThat(eventTypes())
          .containsExactly(
              BEGIN_DRAG,
              END_DRAG,
              MOMENTUM_BEGIN,
              MOMENTUM_END,
              BEGIN_DRAG,
              END_DRAG,
              MOMENTUM_BEGIN,
              MOMENTUM_END,
          )
    }
  }

  @Test
  fun swipeRightAfterAFlingIsNotInterruptedByItsEnd() {
    for (restFrames in 0..4) {
      repeatWithDifferentFlings { speed ->
        drag(speed)
        runFramesUntilAtRest()
        runFrames(restFrames)
        drag(speed)

        val types = eventTypes()
        val begin = types.lastIndexOf(BEGIN_DRAG)
        assertThat(types.subList(begin, begin + 2)).containsExactly(BEGIN_DRAG, END_DRAG)
      }
    }
  }

  @Test
  fun slowSwipeRightAfterASnapSnapsToo() {
    assumeStopsWhereItsScrollerDoes()
    setPagingEnabled(true)
    setSnapInterval(SNAP_INTERVAL)
    for (restFrames in listOf(0, PROMPT_SNAP_FRAMES)) {
      repeatWithDifferentFlings { speed ->
        drag(speed)
        runFramesUntilAtRest()
        runFrames(restFrames)
        drag(speed, slowDistance = -1f)
        assertThat(position % SNAP_INTERVAL).isNotEqualTo(0)
        runFrames()

        assertThat(position % SNAP_INTERVAL).isEqualTo(0)
      }
    }
  }

  @Test
  fun swipeDuringAFlingTakesItOver() {
    drag(-FAST)
    runFrames(10)
    drag(-FAST)
    runFrames()

    assertThat(eventTypes())
        .containsExactly(
            BEGIN_DRAG,
            END_DRAG,
            MOMENTUM_BEGIN,
            BEGIN_DRAG,
            END_DRAG,
            MOMENTUM_BEGIN,
            MOMENTUM_END,
        )
  }

  @Test
  fun pageIsStillReportedAgainAfterItsAnimation() {
    setPagingEnabled(true)
    scrollTo(VIEWPORT_SIZE)
    drag(-FAST)
    runFramesUntil { events.any { it.type == MOMENTUM_END } }
    // An endless pager moves its content on and jumps back. JavaScript may need some time for it.
    runFrames(8)
    scrollTo(VIEWPORT_SIZE)
    runFrames()

    assertThat(events.filter { it.type == MOMENTUM_END }.map { it.position })
        .containsExactly(2 * VIEWPORT_SIZE, VIEWPORT_SIZE)
  }

  @Test
  fun releaseWithoutFlingEndsWithTheScrollThatFollowsIt() {
    // At the start, where a scroller that has never run has its final position too.
    drag(FAST, slowDistance = 0f)
    runFrames(3)
    smoothScrollTo(2000)
    runFrames()

    // The scroll reports its own begin and end.
    assertThat(eventTypes())
        .containsExactly(
            BEGIN_DRAG,
            END_DRAG,
            MOMENTUM_BEGIN,
            MOMENTUM_BEGIN,
            MOMENTUM_END,
            MOMENTUM_END,
        )
    assertThat(events.filter { it.type == MOMENTUM_END }.map { it.position })
        .containsExactly(2000, 2000)
  }

  @Test
  fun flingThatWasStoppedEndsWithTheScrollThatFollowsIt() {
    drag(-FAST)
    runFrames(10)
    abortAnimation()
    runFrames(3)
    smoothScrollTo(0)
    runFrames()

    assertThat(eventTypes())
        .containsExactly(
            BEGIN_DRAG,
            END_DRAG,
            MOMENTUM_BEGIN,
            MOMENTUM_BEGIN,
            MOMENTUM_END,
            MOMENTUM_END,
        )
    assertThat(events.filter { it.type == MOMENTUM_END }.map { it.position }).containsExactly(0, 0)
  }

  @Test
  fun flingIntoAnEdgeEndsWithTheScrollThatFollowsIt() {
    assumeStopsWhereItsScrollerDoes()
    repeatWithDifferentFlings { speed ->
      scrollTo(MAX_POSITION - VIEWPORT_SIZE)
      drag(speed)
      runFramesUntil { position == MAX_POSITION }
      smoothScrollTo(0)
      runFrames()

      assertThat(events.filter { it.type == MOMENTUM_END }.map { it.position })
          .containsExactly(0, 0)
    }
  }

  @Test
  fun wheelNotchesBelongToOneMomentum() {
    repeat(5) {
      wheel()
      runFrames(5)
    }
    runFrames()

    assertThat(eventTypes()).containsExactly(MOMENTUM_BEGIN, MOMENTUM_END)
    assertThat(events.last().type).isEqualTo(MOMENTUM_END)
    assertThat(events.last().position).isEqualTo(position)
  }

  @Test
  fun wheelNotchesShareOneEndInAListThatSnaps() {
    setPagingEnabled(true)
    setSnapInterval(SNAP_INTERVAL)
    repeat(3) {
      wheel()
      // The snap begins 20 ms after the notch.
      runFrames(3)
      runFramesUntilAtRest()
      runFrames(PROMPT_SNAP_FRAMES)
    }
    runFrames()

    assertThat(eventTypes())
        .containsExactly(MOMENTUM_BEGIN, MOMENTUM_BEGIN, MOMENTUM_BEGIN, MOMENTUM_END)
  }

  @Test
  fun flingOfAViewThatIsNotDrawnEnds() {
    drag(-FAST)
    runFrames(10)
    view.visibility = View.INVISIBLE
    runFrames()

    assertMomentumEndedOnce()
  }

  /**
   * NestedScrollView moves its content by the difference to the last position of its scroller,
   * which it does not know for flings that ReactNestedScrollView starts. Then nothing but the lack
   * of movement shows that the fling is over.
   */
  private fun assumeStopsWhereItsScrollerDoes() = assumeFalse(kind == "nested")

  private fun assertMomentumEndedOnce() {
    assertThat(eventTypes()).containsExactly(BEGIN_DRAG, END_DRAG, MOMENTUM_BEGIN, MOMENTUM_END)
    assertThat(events.last().type).isEqualTo(MOMENTUM_END)
    assertThat(events.last().position).isEqualTo(position)
  }

  private fun eventTypes(): List<ScrollEventType?> = events.map { it.type }.filter { it != SCROLL }

  private fun assertEndFollowsLastMovement(frames: Int = PROMPT_FRAMES) {
    assertThat(events.single { it.type == MOMENTUM_END }.frame - lastMovement)
        .isLessThanOrEqualTo(frames)
  }

  /**
   * Runs [test] with flings of different lengths, because the scroll view only checks in every
   * third frame here whether they are over.
   */
  private fun repeatWithDifferentFlings(test: (speed: Float) -> Unit) {
    for (speed in 50..56 step 2) {
      abortAnimation()
      scrollTo(0)
      runFrames(20)
      events.clear()
      test(-speed.toFloat())
    }
  }

  private fun scrollTo(position: Int) {
    if (isHorizontal) view.scrollTo(position, 0) else view.scrollTo(0, position)
  }

  /**
   * Drags by [distance] pixels a frame. With [slowDistance], the finger then moves by that many
   * pixels in every second frame, which is too slow for a fling.
   */
  private fun drag(distance: Float, slowDistance: Float? = null) {
    val downTime = SystemClock.uptimeMillis()
    var at = VIEWPORT_SIZE / 2f
    touch(MotionEvent.ACTION_DOWN, at, downTime)
    repeat(DRAG_FRAMES) {
      runFrames(1)
      at += distance
      touch(MotionEvent.ACTION_MOVE, at, downTime)
    }
    if (slowDistance != null) {
      repeat(SLOW_MOVES) {
        runFrames(2)
        at += slowDistance
        touch(MotionEvent.ACTION_MOVE, at, downTime)
      }
    }
    touch(MotionEvent.ACTION_UP, at, downTime)
  }

  private fun tap() {
    val downTime = SystemClock.uptimeMillis()
    touch(MotionEvent.ACTION_DOWN, VIEWPORT_SIZE / 2f, downTime)
    touch(MotionEvent.ACTION_UP, VIEWPORT_SIZE / 2f, downTime)
  }

  private fun touch(action: Int, at: Float, downTime: Long) {
    val across = VIEWPORT_SIZE / 2f
    val x = if (isHorizontal) at else across
    val y = if (isHorizontal) across else at
    val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
    root.dispatchTouchEvent(event)
    event.recycle()
  }

  private fun wheel() {
    val time = SystemClock.uptimeMillis()
    val axis = if (isHorizontal) MotionEvent.AXIS_HSCROLL else MotionEvent.AXIS_VSCROLL
    val notch = if (isHorizontal) 1f else -1f
    val event =
        MotionEvent.obtain(
            time,
            time,
            MotionEvent.ACTION_SCROLL,
            1,
            arrayOf(MotionEvent.PointerProperties()),
            arrayOf(MotionEvent.PointerCoords().apply { setAxisValue(axis, notch) }),
            0,
            0,
            1f,
            1f,
            0,
            0,
            InputDevice.SOURCE_MOUSE,
            0,
        )
    view.onGenericMotionEvent(event)
    event.recycle()
  }

  /** Runs frames like a device: first the callbacks, then the drawing, which moves a fling. */
  private fun runFrames(count: Int = SETTLE_FRAMES) {
    repeat(count) {
      val before = position
      frame++
      shadowOf(Looper.getMainLooper()).idleFor(FRAME)
      if (view.isShown) view.computeScroll()
      if (position != before) lastMovement = frame
    }
  }

  private fun runFramesUntil(condition: () -> Boolean) {
    repeat(SETTLE_FRAMES) {
      runFrames(1)
      if (condition()) return
    }
    throw AssertionError("Still not the case after $SETTLE_FRAMES frames")
  }

  private fun runFramesUntilAtRest() = runFramesUntil { frame != lastMovement }

  private class TestRoot(context: ThemedReactContext) : FrameLayout(context), RootView {
    override fun onChildStartedNativeGesture(childView: View?, ev: MotionEvent) = Unit

    override fun onChildEndedNativeGesture(childView: View, ev: MotionEvent) = Unit

    override fun handleException(t: Throwable) {
      throw AssertionError(t)
    }
  }

  companion object {
    // EdgeEffect.TYPE_STRETCH, which the SDK hides.
    private const val EDGE_EFFECT_TYPE_STRETCH = 1
    private const val VIEWPORT_SIZE = 1000
    private const val CONTENT_SIZE = 20_000
    private const val MAX_POSITION = CONTENT_SIZE - VIEWPORT_SIZE
    private const val SNAP_INTERVAL = 300
    private const val OTHER_SNAP_INTERVAL = 700
    private const val FAST = 60f
    private const val DRAG_FRAMES = 6
    // Robolectric takes the speed of a finger from its last 200 ms. A touch with more than 17 moves
    // breaks its velocity tracker for the tests that follow.
    private const val SLOW_MOVES = 8
    private const val SETTLE_FRAMES = 200
    // The scroll view checks for movement in every third frame here, so three checks without
    // movement take ten frames or more.
    private const val PROMPT_FRAMES = 6
    // A list with snap positions snaps once more when it has come to rest.
    private const val PROMPT_SNAP_FRAMES = 9
    private val FRAME: Duration = Duration.ofMillis(16)

    private var absorbedFlings = 0

    @JvmStatic
    @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
    fun parameters(): List<Array<String>> =
        listOf(arrayOf("vertical"), arrayOf("horizontal"), arrayOf("nested"))
  }
}
