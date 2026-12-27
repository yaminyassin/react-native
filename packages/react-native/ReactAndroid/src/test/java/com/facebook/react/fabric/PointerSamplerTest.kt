/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.MotionEvent.PointerCoords
import android.view.MotionEvent.PointerProperties
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.widget.FrameLayout
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactTestHelper.createTestReactApplicationContext
import com.facebook.react.fabric.events.EventEmitterWrapper
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsDefaults
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.runtime.ReactSurfaceImpl
import com.facebook.react.runtime.ReactSurfaceView
import com.facebook.react.uimanager.DisplayMetricsHolder
import com.facebook.react.uimanager.JSPointerDispatcher
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactCompoundView
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.FabricEventDispatcher
import com.facebook.react.views.modal.ReactModalHostView
import com.facebook.react.views.scroll.ReactHorizontalScrollView
import com.facebook.react.views.scroll.ReactNestedScrollView
import com.facebook.react.views.scroll.ReactScrollView
import com.facebook.react.views.swiperefresh.ReactSwipeRefreshLayout
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.testutils.shadows.ShadowNativeLoader
import com.facebook.testutils.shadows.ShadowSoLoader
import java.time.Duration
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.within
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.mock
import org.mockito.kotlin.whenever
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock

/** Sends events to a root view as Android does, and looks at the samples that follow from them. */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [ShadowSoLoader::class, ShadowNativeLoader::class])
class PointerSamplerTest {
  private class Reading(values: List<Double>) {
    val time = values[0]
    val x = values[1]
    val y = values[2]
    val screenX = values[3]
    val screenY = values[4]
    val width = values[5]
    val height = values[6]
    val pressure = values[7]
    val altitude = values[8]
    val azimuth = values[9]
  }

  private class Sample(
      val surfaceId: Int,
      val targetPoint: List<Float>,
      val isDirect: Boolean,
      val canHover: Boolean,
      val buttons: Int,
      val metaState: Int,
      val readings: List<Reading>,
      private val description: String,
  ) {
    /** For example `mouse 1 buttons=1 box 10,10 20,10`, with all readings. */
    override fun toString(): String = description
  }

  /** Does with its events what the root views of React Native do. */
  private inner class TestRootView(context: Context) : FrameLayout(context), RootView {
    private val dispatcher = JSPointerDispatcher(this)
    val listeners = HashSet<OnAttachStateChangeListener>()

    override fun addOnAttachStateChangeListener(listener: OnAttachStateChangeListener) {
      super.addOnAttachStateChangeListener(listener)
      listeners.add(listener)
    }

    override fun removeOnAttachStateChangeListener(listener: OnAttachStateChangeListener) {
      super.removeOnAttachStateChangeListener(listener)
      listeners.remove(listener)
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      dispatcher.handleMotionEvent(event, eventDispatcher, true)
      return super.onInterceptTouchEvent(event)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
      dispatcher.handleMotionEvent(event, eventDispatcher, false)
      super.onTouchEvent(event)
      return true
    }

    override fun onInterceptHoverEvent(event: MotionEvent): Boolean {
      dispatcher.handleMotionEvent(event, eventDispatcher, true)
      return super.onInterceptHoverEvent(event)
    }

    override fun onHoverEvent(event: MotionEvent): Boolean {
      dispatcher.handleMotionEvent(event, eventDispatcher, false)
      return super.onHoverEvent(event)
    }

    override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) = Unit

    override fun onChildStartedNativeGesture(childView: View?, ev: MotionEvent) =
        dispatcher.onChildStartedNativeGesture(childView, ev, eventDispatcher)

    override fun onChildEndedNativeGesture(childView: View, ev: MotionEvent) =
        dispatcher.onChildEndedNativeGesture()

    override fun handleException(t: Throwable) = throw t
  }

  private val samples = ArrayList<Sample>()

  /** The directions in which a node allows to scroll. A node that is not in it allows all. */
  private val touchActions = HashMap<Int, Set<String>>()
  private val pressedViews = HashMap<Int, View?>()

  /** The identifiers of the pointers that a node has captured. */
  private val capturedPointers = HashSet<Int>()

  /** What a native listener does when it hears of a sample. */
  private var onSample: () -> Unit = {}

  private var receiver: PointerSampleReceiver? =
      object : PointerSampleReceiver {
        override fun handlePointerSample(
            surfaceId: Int,
            target: EventEmitterWrapper?,
            targetX: Float,
            targetY: Float,
            isInSurface: Boolean,
            isTargetKnown: Boolean,
            isDirect: Boolean,
            canHover: Boolean,
            isCancelled: Boolean,
            pointerId: Int,
            pointerType: Int,
            buttons: Int,
            metaState: Int,
            readings: DoubleArray,
            readingCount: Int,
        ): Boolean {
          if (!isTargetKnown && pointerId !in capturedPointers) {
            return false
          }
          val name =
              when (pointerType) {
                PointerSampleReceiver.POINTER_TYPE_MOUSE -> "mouse"
                PointerSampleReceiver.POINTER_TYPE_PEN -> "pen"
                else -> "touch"
              }
          val tag = eventEmitters.entries.find { it.value === target }?.key ?: surfaceId
          val allReadings =
              readings.take(readingCount * PointerSampleReceiver.READING_SIZE).chunked(
                  PointerSampleReceiver.READING_SIZE
              ) {
                Reading(it.toList())
              }
          val positions =
              allReadings.joinToString(" ") { String.format(Locale.ROOT, "%.0f,%.0f", it.x, it.y) }
          val description =
              when {
                isCancelled -> "cancel"
                !isTargetKnown -> "buttons=$buttons $positions"
                !isInSurface -> "leave"
                else -> "buttons=$buttons ${names[tag] ?: "root"} $positions"
              }
          samples.add(
              Sample(
                  surfaceId,
                  listOf(targetX, targetY),
                  isDirect,
                  canHover,
                  buttons,
                  metaState,
                  allReadings,
                  "$name $pointerId $description",
              )
          )
          if (buttons == 0 || isCancelled) {
            pressedViews.remove(pointerId)
          } else if (pointerId !in pressedViews) {
            pressedViews[pointerId] = root.findViewById(tag)
          }
          onSample()
          return true
        }

        /** Answers like `PointerEventsBackend::canPan()`. */
        override fun canPan(
            pointerId: Int,
            viewTag: Int,
            distanceX: Float,
            distanceY: Float,
        ): Boolean {
          val directions =
              when {
                abs(distanceX) > abs(distanceY) ->
                    if (distanceX > 0) setOf("left") else setOf("right")
                distanceY != 0f -> if (distanceY > 0) setOf("up") else setOf("down")
                else -> ALL_DIRECTIONS
              }
          val tags =
              generateSequence(pressedViews[pointerId]) { it.parent as? View }
                  .map { it.id }
                  .filter { it == SURFACE_ID || it in names }
                  .toList()
          // Without a node of this view all of them count.
          val last = tags.indexOf(viewTag).takeIf { it >= 0 } ?: tags.lastIndex
          return tags.take(last + 1).all { touchActions[it]?.containsAll(directions) != false }
        }
      }

  private val eventEmitters = HashMap<Int, EventEmitterWrapper>()
  private val names = HashMap<Int, String>()

  /** The views of React Native, and the surfaces they are on. */
  private val surfaceIds = HashMap<View, Int>()
  private val sampler =
      PointerSampler({ receiver }) { surfaceId, view, reactTag ->
        eventEmitters[reactTag].takeIf { surfaceIds[view] == surfaceId }
      }

  private lateinit var applicationContext: ReactApplicationContext
  private lateinit var context: ThemedReactContext
  private lateinit var eventDispatcher: FabricEventDispatcher
  private lateinit var root: TestRootView
  private lateinit var parent: ReactViewGroup
  private lateinit var box: ReactViewGroup
  private lateinit var other: ReactViewGroup

  @Before
  fun setUp() {
    ReactNativeFeatureFlagsForTests.setUp()
    ReactNativeFeatureFlags.override(
        object : ReactNativeFeatureFlagsDefaults() {
          override fun enableSharedPointerEventsBackend(): Boolean = true
        }
    )
    setDensity(1f)
    applicationContext = createTestReactApplicationContext()
    eventDispatcher = FabricEventDispatcher(applicationContext, mock(), sampler)
    root = createRootView(SURFACE_ID)
    context = root.context as ThemedReactContext
    parent = addView(root, "parent", ReactViewGroup(context), 0, 0, 200, 200)
    box = addView(parent, "box", ReactViewGroup(context), 0, 0, 100, 100)
    other = addView(root, "other", ReactViewGroup(context), 200, 200, 300, 300)
  }

  @After
  fun tearDown() {
    DisplayMetricsHolder.setScreenDisplayMetrics(null)
  }

  private fun setDensity(density: Float) {
    DisplayMetricsHolder.setScreenDisplayMetrics(
        DisplayMetrics().apply {
          setToDefaults()
          this.density = density
        }
    )
  }

  private fun createRootView(surfaceId: Int): TestRootView =
      TestRootView(ThemedReactContext(applicationContext, applicationContext, null, surfaceId))
          .apply {
            id = surfaceId
            layout(0, 0, 300, 300)
          }

  private fun addRootToWindow(): ViewGroup {
    val container = FrameLayout(context)
    Robolectric.buildActivity(Activity::class.java).setup().get().setContentView(container)
    container.addView(root)
    return container
  }

  private fun <T : View> addView(
      container: ViewGroup,
      name: String,
      view: T,
      left: Int,
      top: Int,
      right: Int,
      bottom: Int,
      index: Int = -1,
  ): T {
    view.id = 100 + 2 * names.size
    container.addView(view, index)
    view.layout(left, top, right, bottom)
    names[view.id] = name
    eventEmitters[view.id] = mock()
    surfaceIds[view] = UIManagerHelper.getSurfaceId(container)
    return view
  }

  // Input

  private class Contact(
      val toolType: Int,
      val x: Float,
      val y: Float,
      val id: Int = 0,
      val pressure: Float = 1f,
      val touchMajor: Float = 0f,
      val touchMinor: Float = 0f,
      val orientation: Float = 0f,
      val tilt: Float = 0f,
  ) {
    fun getProperties() =
        PointerProperties().also {
          it.id = id
          it.toolType = toolType
        }

    fun getCoordinates() =
        PointerCoords().also {
          it.x = x
          it.y = y
          it.pressure = pressure
          it.touchMajor = touchMajor
          it.touchMinor = touchMinor
          it.orientation = orientation
          it.setAxisValue(MotionEvent.AXIS_TILT, tilt)
        }
  }

  private fun finger(x: Float, y: Float, id: Int = 0, pressure: Float = 1f) =
      Contact(MotionEvent.TOOL_TYPE_FINGER, x, y, id, pressure)

  private fun mouse(x: Float, y: Float) = Contact(MotionEvent.TOOL_TYPE_MOUSE, x, y)

  private fun pen(x: Float, y: Float, tilt: Float = 0f, orientation: Float = 0f) =
      Contact(MotionEvent.TOOL_TYPE_STYLUS, x, y, tilt = tilt, orientation = orientation)

  private fun getSource(contact: Contact): Int =
      when (contact.toolType) {
        MotionEvent.TOOL_TYPE_MOUSE -> InputDevice.SOURCE_MOUSE
        MotionEvent.TOOL_TYPE_FINGER -> InputDevice.SOURCE_TOUCHSCREEN
        else -> InputDevice.SOURCE_TOUCHSCREEN or InputDevice.SOURCE_STYLUS
      }

  private val downTimes = HashMap<Int, Long>()

  /**
   * Sends an event to a root view.
   *
   * @param history older positions of the pointers, the oldest ones first
   */
  private fun send(
      action: Int,
      vararg contacts: Contact,
      index: Int = 0,
      buttonState: Int = 0,
      metaState: Int = 0,
      flags: Int = 0,
      source: Int = getSource(contacts[0]),
      deviceId: Int = contacts[0].toolType,
      device: InputDevice? = null,
      history: List<List<Contact>> = listOf(),
      rootView: ViewGroup = root,
  ) {
    ShadowSystemClock.advanceBy(Duration.ofMillis(10))
    val time = SystemClock.uptimeMillis()
    if (action == MotionEvent.ACTION_DOWN || action == ACTION_SAMSUNG_PEN_DOWN) {
      downTimes[deviceId] = time
    }
    val steps = history.map { it.toTypedArray() } + listOf(contacts)
    val event =
        MotionEvent.obtain(
            downTimes[deviceId] ?: time,
            time - steps.size + 1,
            action or (index shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            contacts.size,
            contacts.map { it.getProperties() }.toTypedArray(),
            steps[0].map { it.getCoordinates() }.toTypedArray(),
            metaState,
            buttonState,
            1f,
            1f,
            deviceId,
            0,
            source,
            flags,
        )
    for (step in 1 until steps.size) {
      event.addBatch(
          time - steps.size + 1 + step,
          steps[step].map { it.getCoordinates() }.toTypedArray(),
          metaState,
      )
    }
    shadowOf(event).setDevice(device)
    when (action) {
      MotionEvent.ACTION_HOVER_ENTER,
      MotionEvent.ACTION_HOVER_MOVE,
      MotionEvent.ACTION_HOVER_EXIT -> rootView.dispatchGenericMotionEvent(event)
      else -> rootView.dispatchTouchEvent(event)
    }
    event.recycle()
  }

  /** Reports a gesture like a library that makes its event up. */
  private fun startNativeGesture(view: View) {
    val time = SystemClock.uptimeMillis()
    root.onChildStartedNativeGesture(
        view,
        MotionEvent.obtain(time, time, MotionEvent.ACTION_CANCEL, 0f, 0f, 0),
    )
  }

  private fun advanceTime(milliseconds: Long) {
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(milliseconds))
  }

  /** What arrived since the last call. */
  private fun takeSamples(): List<String> = samples.map { it.toString() }.also { samples.clear() }

  // Root views

  @Test
  fun rootView_sendsItsEventsWhenOnlyTheFlagIsOn() {
    val surface = mock<ReactSurfaceImpl>()
    whenever(surface.eventDispatcher).thenReturn(eventDispatcher)
    val rootView = ReactSurfaceView(context, surface)
    rootView.id = SURFACE_ID
    rootView.layout(0, 0, 300, 300)

    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f), rootView = rootView)

    assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 root 10,10")
  }

  @Test
  fun rootViewInARootView_getsItsInputAlone() {
    val innerRoot = createRootView(20)
    root.addView(innerRoot)
    innerRoot.layout(200, 0, 300, 100)
    addView(innerRoot, "inner", ReactViewGroup(innerRoot.context), 0, 0, 100, 100)

    send(MotionEvent.ACTION_DOWN, finger(210f, 10f))
    send(MotionEvent.ACTION_MOVE, finger(150f, 10f))
    send(MotionEvent.ACTION_UP, finger(210f, 10f))
    assertThat(samples).allMatch { it.surfaceId == 20 }
    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 inner 10,10",
            "touch 2 leave",
            "touch 2 buttons=0 inner 10,10",
        )

    send(MotionEvent.ACTION_HOVER_MOVE, mouse(150f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(210f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(220f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(150f, 10f))
    assertThat(samples.map { it.surfaceId }.distinct()).containsExactly(SURFACE_ID, 20)
    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 parent 150,10",
            "mouse 1 leave",
            "mouse 1 leave",
            // Android turns the first move into an enter, and sends the move too.
            "mouse 1 buttons=0 inner 10,10",
            "mouse 1 buttons=0 inner 10,10",
            "mouse 1 buttons=0 inner 20,10",
            "mouse 1 leave",
            "mouse 1 buttons=0 parent 150,10",
        )
  }

  // Fingers

  @Test
  fun finger_existsFromPressToRelease() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_MOVE, finger(20f, 10f))
    send(MotionEvent.ACTION_UP, finger(20f, 10f))
    assertThat(root.listeners).isEmpty()
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))

    assertThat(samples).allMatch { it.isDirect && !it.canHover && it.surfaceId == SURFACE_ID }
    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 box 10,10",
            "touch 2 buttons=1 box 20,10",
            "touch 2 buttons=0 box 20,10",
            "touch 3 buttons=1 box 10,10",
        )
  }

  @Test
  fun fingerOnTheRootView_isPressedOnce() {
    // No view wants the events, so the root view gets the first one twice.
    send(MotionEvent.ACTION_DOWN, finger(250f, 10f))
    send(MotionEvent.ACTION_MOVE, finger(260f, 10f))
    send(MotionEvent.ACTION_UP, finger(260f, 10f))

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 root 250,10",
            "touch 2 buttons=1 root 260,10",
            "touch 2 buttons=0 root 260,10",
        )
  }

  @Test
  fun fingerThatANativeListenerEnds_isPressedOnce() {
    val container = addRootToWindow()
    onSample = {
      onSample = {}
      container.removeView(root)
    }

    send(MotionEvent.ACTION_DOWN, finger(250f, 10f))

    assertThat(takeSamples()).containsExactly("touch 2 buttons=1 root 250,10", "touch 2 cancel")
  }

  @Test
  fun fingerThatBecomesAPen_isTheSamePointerUntilItsRelease() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f), deviceId = 7)
    send(MotionEvent.ACTION_MOVE, pen(20f, 10f), deviceId = 7)
    send(MotionEvent.ACTION_UP, pen(20f, 10f), deviceId = 7)
    send(MotionEvent.ACTION_HOVER_ENTER, pen(20f, 10f), deviceId = 7)

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 box 10,10",
            "touch 2 buttons=1 box 20,10",
            "touch 2 buttons=0 box 20,10",
            "pen 3 buttons=0 box 20,10",
        )
  }

  @Test
  fun fingerAfterAPen_isAnotherPointer() {
    // One device for both, which uses its identifiers again.
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f), deviceId = 7)
    send(MotionEvent.ACTION_HOVER_EXIT, pen(10f, 10f), deviceId = 7)
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f), deviceId = 7)
    advanceTime(100)

    assertThat(takeSamples())
        .containsExactly("pen 2 buttons=0 box 10,10", "touch 3 buttons=1 box 10,10", "pen 2 cancel")
  }

  @Test
  fun secondFinger_isAnotherPointer() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    send(MotionEvent.ACTION_POINTER_UP, finger(10f, 10f), finger(150f, 10f, id = 1), index = 0)
    send(MotionEvent.ACTION_MOVE, finger(160f, 10f, id = 1))
    send(MotionEvent.ACTION_UP, finger(160f, 10f, id = 1))

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 box 10,10",
            "touch 3 buttons=1 parent 150,10",
            "touch 2 buttons=0 box 10,10",
            "touch 3 buttons=1 parent 160,10",
            "touch 3 buttons=0 parent 160,10",
        )
  }

  @Test
  @Config(sdk = [33, 34])
  fun move_hasTheReadingsOfItsHistoryWithoutRepetitions() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    takeSamples()

    send(
        MotionEvent.ACTION_MOVE,
        finger(30f, 10f),
        history =
            listOf(listOf(finger(10f, 10f)), listOf(finger(20f, 10f)), listOf(finger(20f, 10f))),
    )

    val readings = samples.single().readings
    assertThat(readings.map { it.x }).containsExactly(20.0, 30.0)
    assertThat(readings[1].time - readings[0].time).isEqualTo(2.0)
  }

  @Test
  fun move_canHaveManyReadings() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    takeSamples()

    // The UI thread was busy for a while.
    val positions = (11..60).map { it.toFloat() }
    send(
        MotionEvent.ACTION_MOVE,
        finger(61f, 10f),
        history = positions.map { listOf(finger(it, 10f)) },
    )

    assertThat(samples.single().readings.map { it.x.toFloat() }).isEqualTo(positions + 61f)
  }

  @Test
  fun fingerThatAHeadsetTracks_hovers() {
    send(MotionEvent.ACTION_HOVER_ENTER, finger(10f, 10f))
    send(MotionEvent.ACTION_HOVER_EXIT, finger(10f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_UP, finger(20f, 10f))
    send(MotionEvent.ACTION_HOVER_ENTER, finger(30f, 10f))
    advanceTime(100)
    box.offsetLeftAndRight(50)
    root.viewTreeObserver.dispatchOnPreDraw()
    send(MotionEvent.ACTION_HOVER_EXIT, finger(30f, 10f))
    advanceTime(100)

    assertThat(samples).allMatch { it.isDirect && it.canHover }
    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=0 box 10,10",
            "touch 2 buttons=1 box 10,10",
            "touch 2 buttons=0 box 20,10",
            "touch 2 buttons=0 box 30,10",
            "touch 2 buttons=0 parent 30,10",
            "touch 2 leave",
        )
  }

  @Test
  fun fingerThatExploresTheScreenForAScreenReader_doesNotHover() {
    val accessibilityManager = context.getSystemService(AccessibilityManager::class.java)
    shadowOf(accessibilityManager).setTouchExplorationEnabled(true)

    send(MotionEvent.ACTION_HOVER_ENTER, finger(10f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, finger(20f, 10f))
    send(MotionEvent.ACTION_HOVER_EXIT, finger(20f, 10f))
    advanceTime(100)
    assertThat(takeSamples()).isEmpty()

    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 box 10,10")
  }

  @Test
  fun cancel_endsAllFingers() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    takeSamples()

    send(MotionEvent.ACTION_CANCEL, finger(10f, 10f), finger(150f, 10f, id = 1))

    assertThat(samples.map { it.readings.single().time })
        .containsOnly(SystemClock.uptimeMillis().toDouble())
    assertThat(takeSamples()).containsExactly("touch 2 cancel", "touch 3 cancel")
  }

  @Test
  fun cancel_endsOnlyThePointersOfItsDevice() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f), deviceId = 7)
    send(MotionEvent.ACTION_DOWN, finger(150f, 10f), deviceId = 8)
    send(MotionEvent.ACTION_CANCEL, finger(150f, 10f), deviceId = 8)

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 box 10,10",
            "touch 3 buttons=1 parent 150,10",
            "touch 3 cancel",
        )
  }

  @Test
  fun cancel_leavesAPenThatHovers() {
    // Some tablets have one device for both.
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f), deviceId = 1)
    send(MotionEvent.ACTION_DOWN, finger(50f, 50f, id = 1), deviceId = 1)
    takeSamples()

    send(MotionEvent.ACTION_CANCEL, finger(50f, 50f, id = 1), deviceId = 1)
    advanceTime(100)

    assertThat(takeSamples()).containsExactly("touch 3 cancel")
  }

  @Test
  fun palm_isCancelled() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    takeSamples()

    send(
        MotionEvent.ACTION_POINTER_UP,
        finger(10f, 10f),
        finger(150f, 10f, id = 1),
        index = 1,
        flags = MotionEvent.FLAG_CANCELED,
    )

    assertThat(takeSamples()).containsExactly("touch 3 cancel")
  }

  @Test
  fun alert_cancelsTheFingerUntilItsRelease() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    sampler.cancelPresses()
    send(MotionEvent.ACTION_MOVE, finger(20f, 10f))
    send(MotionEvent.ACTION_UP, finger(20f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 box 10,10",
            "touch 2 cancel",
            "touch 3 buttons=1 box 10,10",
        )
  }

  @Test
  fun activityThatPauses_cancelsWhatIsPressed() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    takeSamples()

    eventDispatcher.onHostPause()

    assertThat(takeSamples()).containsExactly("touch 2 cancel")
  }

  @Test
  fun press_cancelsFingersThatLostTheirRelease() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    takeSamples()

    send(MotionEvent.ACTION_DOWN, finger(20f, 10f))

    assertThat(takeSamples())
        .containsExactly("touch 2 cancel", "touch 3 cancel", "touch 4 buttons=1 box 20,10")
  }

  @Test
  fun press_cancelsAMouseThatIsPressedOnAnotherDevice() {
    val primary = MotionEvent.BUTTON_PRIMARY
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = primary, deviceId = 7)
    send(MotionEvent.ACTION_DOWN, mouse(20f, 10f), buttonState = primary, deviceId = 8)

    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=1 box 10,10",
            "mouse 1 cancel",
            "mouse 1 buttons=1 box 20,10",
        )
  }

  // Mouse

  @Test
  fun mouse_staysTheSamePointerWhileItIsPressed() {
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(20f, 10f))
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(20f, 10f))
    send(MotionEvent.ACTION_DOWN, mouse(20f, 10f), buttonState = MotionEvent.BUTTON_PRIMARY)
    send(MotionEvent.ACTION_UP, mouse(20f, 10f))
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(30f, 10f))
    advanceTime(100)

    assertThat(samples).allMatch { !it.isDirect && it.canHover }
    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 box 10,10",
            "mouse 1 buttons=0 box 20,10",
            "mouse 1 buttons=1 box 20,10",
            "mouse 1 buttons=0 box 20,10",
            "mouse 1 buttons=0 box 30,10",
        )
  }

  @Test
  fun alert_cancelsTheMouseOnlyWhileItIsPressed() {
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    sampler.cancelPresses()
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f))
    sampler.cancelPresses()
    send(MotionEvent.ACTION_UP, mouse(20f, 10f))
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(20f, 10f))

    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 box 10,10",
            "mouse 1 buttons=1 box 10,10",
            "mouse 1 cancel",
            "mouse 1 buttons=0 box 20,10",
        )
  }

  @Test
  fun mouse_leavesAtOnceWhenItMovesOutOfTheRootView() {
    for ((x, y) in listOf(300f to 0f, 0f to 300f, -1f to 0f, 0f to -1f)) {
      send(MotionEvent.ACTION_HOVER_ENTER, mouse(0f, 0f))
      send(MotionEvent.ACTION_HOVER_EXIT, mouse(x, y))

      assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 box 0,0", "mouse 1 leave")
    }
  }

  @Test
  fun mouse_leavesWhenNothingFollowsTheEndOfItsHover() {
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(10f, 10f))
    assertThat(takeSamples()).hasSize(1)

    advanceTime(100)

    assertThat(takeSamples()).containsExactly("mouse 1 leave")
  }

  @Test
  fun hoveringPointer_leavesWhenNothingFollowsItsRelease() {
    val ends = listOf(mouse(10f, 10f) to "mouse 1 leave", pen(10f, 10f) to "pen 2 cancel")
    for ((contact, end) in ends) {
      send(MotionEvent.ACTION_HOVER_ENTER, contact)
      send(MotionEvent.ACTION_DOWN, contact)
      send(MotionEvent.ACTION_UP, contact)
      assertThat(takeSamples()).hasSize(3)

      advanceTime(100)

      assertThat(takeSamples()).containsExactly(end)
    }
  }

  @Test
  fun hoveringPointer_staysPressedWhenItsHoverEndsAfterThePress() {
    // Android ends the hover first. Nothing says that every device has to.
    for (contact in listOf(mouse(10f, 10f), pen(10f, 10f))) {
      send(MotionEvent.ACTION_HOVER_ENTER, contact)
      send(MotionEvent.ACTION_DOWN, contact)
      assertThat(takeSamples()).hasSize(2)

      send(MotionEvent.ACTION_HOVER_EXIT, contact)
      advanceTime(100)

      assertThat(takeSamples()).isEmpty()
    }
  }

  @Test
  fun mouse_isReleasedAlsoWhenTheEventStillHasItsButton() {
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = MotionEvent.BUTTON_PRIMARY)
    send(MotionEvent.ACTION_UP, mouse(10f, 10f), buttonState = MotionEvent.BUTTON_PRIMARY)

    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=1 box 10,10", "mouse 1 buttons=0 box 10,10")
  }

  @Test
  fun mouse_staysWhenAViewTakesItsHoverFromTheRootView() {
    box.setOnHoverListener { _, _ -> true }
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(250f, 10f))
    // After this move, the root view hears for itself that the hover has ended.
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f))
    advanceTime(100)

    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=0 root 250,10", "mouse 1 buttons=0 box 10,10")
  }

  @Test
  fun mouseButtons_areThoseOfTheSpecification() {
    val primary = MotionEvent.BUTTON_PRIMARY
    val secondary = MotionEvent.BUTTON_SECONDARY
    val forward = MotionEvent.BUTTON_FORWARD
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = primary)
    send(MotionEvent.ACTION_MOVE, mouse(10f, 10f), buttonState = primary or secondary)
    send(MotionEvent.ACTION_MOVE, mouse(10f, 10f), buttonState = secondary or forward)
    send(MotionEvent.ACTION_UP, mouse(10f, 10f), buttonState = forward)
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f), buttonState = forward)
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f))

    assertThat(samples.map { it.buttons }).containsExactly(1, 3, 18, 16, 16, 0)
  }

  @Test
  fun buttonChangeWithOlderReadings_isASampleOfItsOwn() {
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = MotionEvent.BUTTON_PRIMARY)
    takeSamples()

    send(
        MotionEvent.ACTION_MOVE,
        mouse(40f, 10f),
        buttonState = MotionEvent.BUTTON_PRIMARY or MotionEvent.BUTTON_SECONDARY,
        history = listOf(listOf(mouse(20f, 10f)), listOf(mouse(30f, 10f))),
    )

    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=3 box 20,10", "mouse 1 buttons=3 box 30,10 40,10")
  }

  @Test
  fun buttonChangeWithOlderReadings_canEndThePointer() {
    val container = addRootToWindow()
    for (endPointer in listOf({ sampler.cancelPresses() }, { container.removeView(root) })) {
      send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = MotionEvent.BUTTON_PRIMARY)
      takeSamples()
      // A native listener that hears of the button.
      onSample = {
        onSample = {}
        endPointer()
      }

      send(
          MotionEvent.ACTION_MOVE,
          mouse(40f, 10f),
          buttonState = MotionEvent.BUTTON_PRIMARY or MotionEvent.BUTTON_SECONDARY,
          history = listOf(listOf(mouse(20f, 10f)), listOf(mouse(30f, 10f))),
      )

      assertThat(takeSamples()).containsExactly("mouse 1 buttons=3 box 20,10", "mouse 1 cancel")
    }
  }

  @Test
  fun mouse_isKnownByItsToolOrItsSource() {
    // A finger on a touchpad moves the mouse, and some tablets have a mouse of their own.
    send(MotionEvent.ACTION_HOVER_ENTER, finger(10f, 10f), source = InputDevice.SOURCE_MOUSE)
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(20f, 10f), source = InputDevice.SOURCE_STYLUS)

    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=0 box 10,10", "mouse 1 buttons=0 box 20,10")
  }

  @Test
  fun mouse_isTheSamePointerForAllDevices() {
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f), deviceId = 7)
    send(
        MotionEvent.ACTION_DOWN,
        mouse(20f, 10f),
        buttonState = MotionEvent.BUTTON_PRIMARY,
        deviceId = 8,
    )
    send(
        MotionEvent.ACTION_MOVE,
        mouse(30f, 10f),
        buttonState = MotionEvent.BUTTON_PRIMARY,
        deviceId = 8,
    )
    // The other one has no pressed button.
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(10f, 10f), deviceId = 7)
    advanceTime(100)

    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 box 10,10",
            "mouse 1 buttons=1 box 20,10",
            "mouse 1 buttons=1 box 30,10",
        )

    // Only the one that has moved it last can say that it is gone.
    send(MotionEvent.ACTION_UP, mouse(30f, 10f), deviceId = 8)
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(30f, 10f), deviceId = 8)
    takeSamples()
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(10f, 10f), deviceId = 7)
    advanceTime(100)
    assertThat(takeSamples()).isEmpty()
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(30f, 10f), deviceId = 8)
    advanceTime(100)
    assertThat(takeSamples()).containsExactly("mouse 1 leave")
  }

  @Test
  fun mouseThatGoesAwayWithAPressedButton_isCancelled() {
    val back = MotionEvent.BUTTON_BACK
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f), buttonState = back)
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(10f, 10f), buttonState = back)
    advanceTime(100)

    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 box 10,10",
            "mouse 1 buttons=8 box 10,10",
            "mouse 1 cancel",
        )
  }

  @Test
  fun mouse_movesToAnotherRootView() {
    val otherRoot = createRootView(20)
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(5f, 5f), rootView = otherRoot)
    // The system tells the old root view last.
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(55f, 10f), flags = FLAG_HOVER_EXIT_PENDING)
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(55f, 10f))
    advanceTime(100)

    assertThat(samples.map { it.surfaceId }).containsExactly(SURFACE_ID, SURFACE_ID, 20)
    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 box 10,10",
            "mouse 1 leave",
            "mouse 1 buttons=0 root 5,5",
        )
  }

  @Test
  fun hoveringPointer_staysTheSameInAModal() {
    val modal = addView(root, "modal", ReactModalHostView(context), 0, 0, 300, 300)
    val panel = addView(modal, "panel", ReactViewGroup(context), 0, 0, 100, 100)
    val modalRoot = panel.parent as ReactModalHostView.DialogRootViewGroup
    modalRoot.eventDispatcher = eventDispatcher
    modalRoot.isContentSized = true
    modalRoot.layout(0, 0, 300, 300)
    for (contact in listOf(mouse(10f, 10f), pen(10f, 10f))) {
      send(MotionEvent.ACTION_HOVER_ENTER, contact)
      send(MotionEvent.ACTION_HOVER_ENTER, contact, rootView = modalRoot)
      // The system tells the old root view last.
      send(MotionEvent.ACTION_HOVER_EXIT, contact)
      advanceTime(100)
    }

    // The panel is in the window of the modal, not in the one of the root view.
    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=0 modal 10,10",
            "mouse 1 buttons=0 panel 10,10",
            "pen 2 buttons=0 modal 10,10",
            "pen 2 buttons=0 panel 10,10",
        )

    root.viewTreeObserver.dispatchOnPreDraw()
    assertThat(takeSamples()).isEmpty()
    modalRoot.viewTreeObserver.dispatchOnPreDraw()
    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=0 panel 10,10", "pen 2 buttons=0 panel 10,10")
  }

  @Test
  fun mouseThatWasPressedSomewhereElse_isIgnoredUntilItsRelease() {
    val button = MotionEvent.BUTTON_BACK
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f), buttonState = button)
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(20f, 10f), buttonState = button)
    assertThat(takeSamples()).isEmpty()

    send(MotionEvent.ACTION_HOVER_MOVE, mouse(30f, 10f))
    assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 box 30,10")
  }

  @Test
  @Config(sdk = [34])
  fun gestureOnATouchpad_canBeTakenOverByTheSystem() {
    // Not every cancel says that it ends a gesture.
    for (classification in
        listOf(MotionEvent.CLASSIFICATION_NONE, MotionEvent.CLASSIFICATION_PINCH)) {
      send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
      send(MotionEvent.ACTION_HOVER_EXIT, mouse(10f, 10f))
      val pinch = mock<MotionEvent>()
      whenever(pinch.deviceId).thenReturn(MotionEvent.TOOL_TYPE_MOUSE)
      whenever(pinch.classification).thenReturn(MotionEvent.CLASSIFICATION_PINCH)
      whenever(pinch.actionMasked).thenReturn(MotionEvent.ACTION_DOWN)
      sampler.handleMotionEvent(root, pinch, true)
      takeSamples()

      // A finger on the screen has nothing to do with it.
      send(MotionEvent.ACTION_CANCEL, finger(10f, 10f))
      advanceTime(100)
      assertThat(takeSamples()).isEmpty()

      whenever(pinch.classification).thenReturn(classification)
      whenever(pinch.actionMasked).thenReturn(MotionEvent.ACTION_CANCEL)
      sampler.handleMotionEvent(root, pinch, true)
      advanceTime(100)
      assertThat(takeSamples()).containsExactly("mouse 1 leave")
    }
  }

  @Test
  @Config(sdk = [34])
  fun gestureOnATouchpad_letsTheMouseRest() {
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    send(MotionEvent.ACTION_HOVER_EXIT, mouse(10f, 10f))
    val scroll = mock<MotionEvent>()
    whenever(scroll.deviceId).thenReturn(MotionEvent.TOOL_TYPE_MOUSE)
    whenever(scroll.classification).thenReturn(MotionEvent.CLASSIFICATION_TWO_FINGER_SWIPE)
    whenever(scroll.actionMasked).thenReturn(MotionEvent.ACTION_DOWN)
    sampler.handleMotionEvent(root, scroll, true)
    advanceTime(100)
    whenever(scroll.actionMasked).thenReturn(MotionEvent.ACTION_UP)
    sampler.handleMotionEvent(root, scroll, true)
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(20f, 10f))
    advanceTime(100)

    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=0 box 10,10", "mouse 1 buttons=0 box 20,10")

    // Another touchpad does not know where the mouse is.
    whenever(scroll.deviceId).thenReturn(7)
    sampler.handleMotionEvent(root, scroll, true)
    advanceTime(100)
    assertThat(takeSamples()).isEmpty()

    // The window is not under the mouse any more after this one.
    whenever(scroll.deviceId).thenReturn(MotionEvent.TOOL_TYPE_MOUSE)
    sampler.handleMotionEvent(root, scroll, true)
    advanceTime(100)
    assertThat(takeSamples()).containsExactly("mouse 1 leave")
  }

  // Pen

  @Test
  fun pen_isCancelledWhenItIsTooFarAwayFromTheScreen() {
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f))
    send(MotionEvent.ACTION_HOVER_EXIT, pen(10f, 10f))
    advanceTime(100)

    assertThat(takeSamples()).containsExactly("pen 2 buttons=0 box 10,10", "pen 2 cancel")
  }

  @Test
  fun pen_leavesWhenItMovesOutOfTheRootView() {
    send(MotionEvent.ACTION_HOVER_ENTER, pen(290f, 290f))
    send(MotionEvent.ACTION_HOVER_EXIT, pen(310f, 290f))

    assertThat(takeSamples()).containsExactly("pen 2 buttons=0 other 290,290", "pen 2 leave")
  }

  @Test
  fun penButtons_areThoseOfTheSpecification() {
    val barrel = MotionEvent.BUTTON_STYLUS_PRIMARY
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f))
    send(MotionEvent.ACTION_HOVER_MOVE, pen(10f, 10f), buttonState = barrel)
    send(MotionEvent.ACTION_DOWN, pen(10f, 10f), buttonState = barrel)
    send(
        MotionEvent.ACTION_MOVE,
        pen(10f, 10f),
        buttonState = MotionEvent.BUTTON_STYLUS_SECONDARY,
    )
    send(MotionEvent.ACTION_MOVE, pen(10f, 10f))
    send(MotionEvent.ACTION_UP, pen(10f, 10f))

    assertThat(samples).allMatch { it.isDirect && it.canHover }
    assertThat(samples.map { it.buttons }).containsExactly(0, 2, 3, 5, 1, 0)
  }

  @Test
  fun penThatComesWithAPressedButton_isPressed() {
    send(
        MotionEvent.ACTION_HOVER_ENTER,
        pen(10f, 10f),
        buttonState = MotionEvent.BUTTON_STYLUS_PRIMARY,
    )

    assertThat(takeSamples()).containsExactly("pen 2 buttons=2 box 10,10")
  }

  @Test
  fun penThatDoesNotHover_isGoneAfterItsRelease() {
    val eraser = Contact(MotionEvent.TOOL_TYPE_ERASER, 10f, 10f)
    send(MotionEvent.ACTION_DOWN, eraser)
    send(MotionEvent.ACTION_UP, eraser)

    assertThat(samples).noneMatch { it.canHover }
    assertThat(takeSamples())
        .containsExactly("pen 2 buttons=32 box 10,10", "pen 2 buttons=0 box 10,10")
  }

  @Test
  fun penOnATabletWithoutAScreen_isNotDirect() {
    val device = mock<InputDevice>()
    for ((isExternal, isTouchScreen) in listOf(true to false, true to true, false to false)) {
      whenever(device.isExternal).thenReturn(isExternal)
      whenever(device.supportsSource(InputDevice.SOURCE_TOUCHSCREEN)).thenReturn(isTouchScreen)
      send(MotionEvent.ACTION_DOWN, pen(10f, 10f), device = device)
      send(MotionEvent.ACTION_UP, pen(10f, 10f), device = device)
    }

    // The tablet, a monitor with a pen of its own, and the screen of a phone.
    assertThat(samples.filter { it.buttons != 0 }.map { it.isDirect })
        .containsExactly(false, true, true)
  }

  @Test
  fun samsungPenWithButton_hasOtherActions() {
    val button = MotionEvent.BUTTON_SECONDARY
    send(ACTION_SAMSUNG_PEN_DOWN, pen(10f, 10f), buttonState = button)
    send(213, pen(20f, 10f), buttonState = button)
    send(214, pen(20f, 10f), buttonState = button)
    assertThat(takeSamples())
        .containsExactly(
            "pen 2 buttons=3 box 10,10",
            "pen 2 buttons=3 box 20,10",
            "pen 2 cancel",
        )

    send(ACTION_SAMSUNG_PEN_DOWN, pen(10f, 10f), buttonState = button)
    send(212, pen(20f, 10f))
    assertThat(takeSamples())
        .containsExactly("pen 3 buttons=3 box 10,10", "pen 3 buttons=0 box 20,10")
  }

  @Test
  fun penAngles_areThoseOfTheSpecification() {
    // Tilted by 30 degrees. The pen points up, right, down, almost left, and between left and down.
    for (orientation in listOf(0.0, PI / 2, PI, -PI / 2 + 0.1, -3 * PI / 4)) {
      send(
          MotionEvent.ACTION_HOVER_MOVE,
          pen(10f, 10f, tilt = (PI / 6).toFloat(), orientation = orientation.toFloat()),
      )
    }

    val readings = samples.map { it.readings.single() }
    assertThat(readings).allSatisfy { assertThat(it.altitude).isCloseTo(PI / 3, within(1e-6)) }
    assertThat(readings.map { it.azimuth }.toDoubleArray())
        .containsExactly(doubleArrayOf(PI / 2, PI, 3 * PI / 2, 0.1, 7 * PI / 4), within(1e-6))

    send(MotionEvent.ACTION_DOWN, Contact(MotionEvent.TOOL_TYPE_FINGER, 10f, 10f, tilt = 0.5f))
    assertThat(samples.last().readings.single().altitude).isEqualTo(PI / 2)
  }

  // Measurements

  @Test
  fun lengths_areInDips() {
    setDensity(2f)
    send(
        MotionEvent.ACTION_DOWN,
        Contact(MotionEvent.TOOL_TYPE_FINGER, 20f, 40f, touchMajor = 30f, touchMinor = 10f),
    )

    val reading = samples.single().readings.single()
    assertThat(listOf(reading.x, reading.y)).containsExactly(10.0, 20.0)
    assertThat(reading.width).isCloseTo(5.0, within(1e-6))
    assertThat(reading.height).isCloseTo(15.0, within(1e-6))
  }

  @Test
  fun contactSize_isTheBoxAroundTheEllipse() {
    send(
        MotionEvent.ACTION_DOWN,
        Contact(
            MotionEvent.TOOL_TYPE_FINGER,
            10f,
            10f,
            touchMajor = 30f,
            touchMinor = 10f,
            orientation = (PI / 2).toFloat(),
        ),
    )

    // Not every device measures the minor axis.
    send(
        MotionEvent.ACTION_MOVE,
        Contact(MotionEvent.TOOL_TYPE_FINGER, 10f, 10f, touchMajor = 20f),
    )
    send(MotionEvent.ACTION_MOVE, finger(10f, 10f))

    val sizes = samples.map { it.readings.single() }.flatMap { listOf(it.width, it.height) }
    assertThat(sizes.toDoubleArray())
        .containsExactly(doubleArrayOf(30.0, 10.0, 20.0, 20.0, 1.0, 1.0), within(1e-4))
  }

  @Test
  fun pressure_isUnknownUntilTheDeviceMeasuresIt() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f, pressure = 1f), deviceId = 7)
    send(MotionEvent.ACTION_MOVE, finger(10f, 10f, pressure = 0.25f), deviceId = 7)
    send(MotionEvent.ACTION_MOVE, finger(10f, 10f, pressure = 1f), deviceId = 7)
    send(MotionEvent.ACTION_UP, finger(10f, 10f, pressure = 1f), deviceId = 7)
    assertThat(samples.map { it.readings.single().pressure })
        .containsExactly(Double.NaN, 0.25, 1.0, 1.0)
    takeSamples()

    // The next finger on the device, a pen on it, and another device.
    for ((contact, deviceId) in
        listOf(finger(10f, 10f) to 7, pen(10f, 10f) to 7, finger(10f, 10f) to 8)) {
      send(MotionEvent.ACTION_DOWN, contact, deviceId = deviceId)
      send(MotionEvent.ACTION_UP, contact, deviceId = deviceId)
    }
    assertThat(samples.filter { it.buttons != 0 }.map { it.readings.single().pressure })
        .containsExactly(1.0, Double.NaN, Double.NaN)

    // Without a contact the pressure is 0 on every device.
    val hoveringPen = Contact(MotionEvent.TOOL_TYPE_STYLUS, 10f, 10f, pressure = 0f)
    send(MotionEvent.ACTION_HOVER_ENTER, hoveringPen, deviceId = 9)
    send(MotionEvent.ACTION_DOWN, pen(10f, 10f), deviceId = 9)
    assertThat(samples.last().readings.single().pressure).isNaN()
  }

  @Test
  fun mouse_doesNotMeasureAnything() {
    send(
        MotionEvent.ACTION_DOWN,
        Contact(MotionEvent.TOOL_TYPE_MOUSE, 10f, 10f, touchMajor = 5f, orientation = 1f),
        buttonState = MotionEvent.BUTTON_PRIMARY,
        metaState = KeyEvent.META_CTRL_ON,
    )

    val reading = samples.single().readings.single()
    assertThat(listOf(reading.width, reading.height, reading.pressure))
        .containsExactly(1.0, 1.0, Double.NaN)
    assertThat(listOf(reading.altitude, reading.azimuth)).containsExactly(PI / 2, 0.0)
    assertThat(samples.single().metaState).isEqualTo(KeyEvent.META_CTRL_ON)
  }

  // Targets

  @Test
  fun target_isTheClosestNodeOfAViewThatReactDoesNotKnow() {
    val foreignParent = FrameLayout(context)
    foreignParent.layout(5, 0, 55, 50)
    foreignParent.scrollY = 20
    box.addView(foreignParent)
    val foreignView = View(context)
    foreignView.id = 1000
    foreignView.layout(2, 20, 50, 70)
    foreignParent.addView(foreignView)
    box.offsetLeftAndRight(3)

    send(MotionEvent.ACTION_DOWN, finger(20f, 10f))

    assertThat(samples.single().targetPoint).containsExactly(17f, 10f)
    assertThat(takeSamples()).containsExactly("touch 2 buttons=1 box 20,10")

    // Libraries generate identifiers, and can come to the one of another view.
    foreignView.id = other.id
    send(MotionEvent.ACTION_DOWN, finger(20f, 10f))
    assertThat(takeSamples()).contains("touch 3 buttons=1 box 20,10")
  }

  @Test
  fun target_comesWithItsPointAlsoFromAViewInItThatIsTransformed() {
    val turnedView = FrameLayout(context)
    turnedView.layout(10, 10, 60, 60)
    turnedView.rotation = 90f
    box.addView(turnedView)
    val scaledView = View(context)
    scaledView.layout(0, 0, 25, 25)
    scaledView.pivotX = 0f
    scaledView.pivotY = 0f
    scaledView.scaleX = 2f
    scaledView.scaleY = 2f
    scaledView.translationX = 5f
    turnedView.addView(scaledView)

    send(MotionEvent.ACTION_DOWN, finger(30f, 20f))

    val (x, y) = samples.single().targetPoint
    assertThat(x).isCloseTo(30f, within(0.01f))
    assertThat(y).isCloseTo(20f, within(0.01f))
    assertThat(takeSamples()).containsExactly("touch 2 buttons=1 box 30,20")
  }

  @Test
  fun target_isTheWholeTextWhenAPartOfItHasNoNode() {
    val text =
        object : View(context), ReactCompoundView {
          override fun reactTagForTouch(touchX: Float, touchY: Float): Int =
              if (touchX < 50) 1 else id
        }
    addView(root, "text", text, 200, 0, 300, 100)

    send(MotionEvent.ACTION_DOWN, finger(210f, 10f))
    send(MotionEvent.ACTION_MOVE, finger(260f, 10f))

    assertThat(takeSamples())
        .containsExactly("touch 2 buttons=1 text 210,10", "touch 2 buttons=1 text 260,10")
  }

  @Test
  fun target_comesWithThePointInIt() {
    setDensity(2f)
    val scrollView = addView(root, "scroll view", ReactScrollView(context), 20, 0, 220, 200)
    val content = addView(scrollView, "content", ReactViewGroup(context), 0, 0, 200, 1000)
    val item = addView(content, "item", ReactViewGroup(context), 40, 300, 140, 400)
    scrollView.scrollTo(0, 260)
    item.pivotX = 0f
    item.scaleX = 2f

    send(MotionEvent.ACTION_DOWN, finger(80f, 60f))
    assertThat(samples.single().targetPoint).containsExactly(5f, 10f)
    assertThat(takeSamples()).containsExactly("touch 2 buttons=1 item 40,30")

    root.removeView(scrollView)
    send(MotionEvent.ACTION_DOWN, finger(250f, 60f))
    assertThat(samples.last().targetPoint).containsExactly(125f, 30f)
    assertThat(takeSamples()).contains("touch 3 buttons=1 root 125,30")
  }

  @Test
  fun target_isLeftOutWhenNothingDependsOnIt() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    capturedPointers.add(2)
    send(MotionEvent.ACTION_MOVE, finger(20f, 10f))
    capturedPointers.clear()
    send(MotionEvent.ACTION_MOVE, finger(30f, 10f))
    capturedPointers.add(2)
    send(MotionEvent.ACTION_UP, finger(150f, 10f))
    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 box 10,10",
            "touch 2 buttons=1 20,10",
            "touch 2 buttons=1 box 30,10",
            "touch 2 buttons=0 parent 150,10",
        )
  }

  @Test
  fun target_ofAMouseIsKnownAgainAfterTheCapture() {
    addRootToWindow()
    send(MotionEvent.ACTION_HOVER_ENTER, mouse(10f, 10f))
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = 1)
    capturedPointers.add(1)
    takeSamples()

    send(MotionEvent.ACTION_MOVE, mouse(150f, 10f), buttonState = 1)
    root.viewTreeObserver.dispatchOnPreDraw()
    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=1 150,10", "mouse 1 buttons=1 150,10")

    send(MotionEvent.ACTION_UP, mouse(150f, 10f))
    root.viewTreeObserver.dispatchOnPreDraw()
    assertThat(takeSamples())
        .containsExactly("mouse 1 buttons=0 parent 150,10", "mouse 1 buttons=0 parent 150,10")
  }

  @Test
  fun target_respectsThePointerEventsOfScrollViews() {
    val targets =
        PointerEvents.entries.associateWith { pointerEvents ->
          listOf(
                  ReactScrollView(context).also { it.pointerEvents = pointerEvents },
                  ReactNestedScrollView(context).also { it.pointerEvents = pointerEvents },
                  ReactHorizontalScrollView(context).also { it.pointerEvents = pointerEvents },
              )
              .map { view ->
                addView(root, "scroll view", view, 0, 0, 200, 200)
                addView(view, "content", ReactViewGroup(context), 0, 0, 200, 200)
                send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
                send(MotionEvent.ACTION_CANCEL, finger(10f, 10f))
                root.removeView(view)
                takeSamples().first().substringAfter("buttons=1 ").substringBefore(" 10,10")
              }
              .distinct()
        }

    assertThat(targets)
        .isEqualTo(
            mapOf(
                PointerEvents.NONE to listOf("box"),
                PointerEvents.BOX_NONE to listOf("content"),
                PointerEvents.BOX_ONLY to listOf("scroll view"),
                PointerEvents.AUTO to listOf("content"),
            )
        )
  }

  @Test
  fun viewThatSticksOutOfTheRootView_isNotFoundOutside() {
    root.clipChildren = false
    addView(root, "wide", ReactViewGroup(context), 250, 0, 350, 100)
    val button = MotionEvent.BUTTON_PRIMARY
    send(MotionEvent.ACTION_DOWN, mouse(10f, 10f), buttonState = button)
    send(MotionEvent.ACTION_MOVE, mouse(290f, 10f), buttonState = button)
    send(MotionEvent.ACTION_MOVE, mouse(310f, 10f), buttonState = button)

    assertThat(takeSamples())
        .containsExactly(
            "mouse 1 buttons=1 box 10,10",
            "mouse 1 buttons=1 wide 290,10",
            "mouse 1 leave",
        )
  }

  @Test
  fun viewsThatChange_areFoundUnderAPointerThatRests() {
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    takeSamples()

    parent.removeView(box)
    root.viewTreeObserver.dispatchOnPreDraw()

    // A finger that rests does not cross borders on the web either.
    assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 parent 10,10")
  }

  @Test
  fun mouseThatRests_staysAtItsPlaceOnTheScreenWhenTheRootViewMoves() {
    addRootToWindow()
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(140f, 30f))
    assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 parent 140,30")

    // Like the window that it is in.
    root.offsetLeftAndRight(100)
    root.offsetTopAndBottom(20)
    root.viewTreeObserver.dispatchOnPreDraw()

    val reading = samples.single().readings.single()
    assertThat(listOf(reading.screenX, reading.screenY)).containsExactly(140.0, 30.0)
    assertThat(takeSamples()).containsExactly("mouse 1 buttons=0 box 40,10")
  }

  @Test
  fun rootViewThatGoesAway_endsItsPointers() {
    val container = addRootToWindow()
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(20f, 10f))
    takeSamples()

    container.removeView(root)

    assertThat(takeSamples()).containsExactly("mouse 1 leave", "touch 2 cancel")
  }

  @Test
  fun stoppedInstance_forgetsItsPointers() {
    addRootToWindow()
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    sampler.cancelPresses()
    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    takeSamples()
    val oldReceiver = receiver

    receiver = null
    root.viewTreeObserver.dispatchOnPreDraw()
    receiver = oldReceiver
    root.viewTreeObserver.dispatchOnPreDraw()
    (root.parent as ViewGroup).removeView(root)

    assertThat(takeSamples()).isEmpty()
  }

  // Native gestures

  private fun addScrollView(): ReactScrollView {
    val view = addView(root, "scroll view", ReactScrollView(context), 0, 0, 200, 200)
    addView(view, "content", ReactViewGroup(context), 0, 0, 200, 1000)
    return view
  }

  /** Adds a view that is wider than what is around it. */
  private fun addWideContent(scrollView: ReactHorizontalScrollView): ReactViewGroup =
      addView(scrollView, "wide content", ReactViewGroup(context), 0, 0, 1000, 200)

  /** Adds a view that the user can pull to refresh, and what is in it. */
  private fun <T : View> addRefreshLayout(container: ViewGroup, content: T): T {
    val layout = addView(container, "refresh", ReactSwipeRefreshLayout(context), 0, 0, 200, 200)
    // The circle is the last view.
    addView(layout, "refresh content", content, 0, 0, 200, 200, index = 0)
    // The layout sets the target of the gesture.
    val size = View.MeasureSpec.makeMeasureSpec(200, View.MeasureSpec.EXACTLY)
    layout.measure(size, size)
    layout.layout(0, 0, 200, 200)
    return content
  }

  @Test
  fun scroll_cancelsTheFingerUntilItsRelease() {
    val scrollView = addScrollView()
    send(MotionEvent.ACTION_DOWN, finger(10f, 100f))
    send(MotionEvent.ACTION_MOVE, finger(10f, 50f))
    send(MotionEvent.ACTION_MOVE, finger(10f, 20f))
    // The view would go on to scroll after a fast release.
    ShadowSystemClock.advanceBy(Duration.ofSeconds(1))
    send(MotionEvent.ACTION_MOVE, finger(10f, 20f))
    send(MotionEvent.ACTION_UP, finger(10f, 20f))
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))

    assertThat(scrollView.scrollY).isGreaterThan(0)
    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 content 10,100",
            "touch 2 buttons=1 content 10,50",
            "touch 2 cancel",
            "touch 3 buttons=1 content 10,10",
        )
  }

  @Test
  fun scroll_takesNewFingersOnItsView() {
    addScrollView()
    send(MotionEvent.ACTION_DOWN, finger(10f, 100f))
    send(MotionEvent.ACTION_MOVE, finger(10f, 50f))
    takeSamples()

    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 40f), finger(150f, 10f, id = 1), index = 1)
    send(MotionEvent.ACTION_MOVE, finger(10f, 40f), finger(150f, 20f, id = 1))
    send(
        MotionEvent.ACTION_POINTER_DOWN,
        finger(10f, 40f),
        finger(150f, 20f, id = 1),
        finger(250f, 250f, id = 2),
        index = 2,
    )

    // The backend does not know the first one and ignores it.
    assertThat(takeSamples()).containsExactly("touch 3 cancel", "touch 4 buttons=1 other 250,250")
  }

  @Test
  fun scroll_leavesFingersNextToItsView() {
    addScrollView()
    send(MotionEvent.ACTION_DOWN, finger(250f, 250f))
    send(MotionEvent.ACTION_POINTER_DOWN, finger(250f, 250f), finger(10f, 99f, id = 1), index = 1)
    takeSamples()

    send(MotionEvent.ACTION_MOVE, finger(251f, 250f), finger(10f, 50f, id = 1))

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 other 251,250",
            "touch 3 buttons=1 content 10,50",
            "touch 3 cancel",
        )
  }

  @Test
  fun gestureWithAMadeUpEvent_takesEveryFinger() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    send(MotionEvent.ACTION_POINTER_UP, finger(10f, 10f), finger(150f, 10f, id = 1), index = 0)
    takeSamples()

    // The event only knows a finger with the identifier 0.
    startNativeGesture(parent)

    assertThat(takeSamples()).containsExactly("touch 3 cancel")
  }

  @Test
  fun scroll_canGoFromAViewToTheOneAroundIt() {
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    takeSamples()

    startNativeGesture(box)
    startNativeGesture(parent)
    assertThat(takeSamples()).containsExactly("touch 2 cancel")

    send(MotionEvent.ACTION_POINTER_DOWN, finger(10f, 10f), finger(150f, 10f, id = 1), index = 1)
    assertThat(takeSamples()).containsExactly("touch 3 cancel")
  }

  @Test
  fun scroll_cancelsOnlyPressedPointersOfItsDevice() {
    addScrollView()
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(150f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(10f, 100f))
    takeSamples()

    send(MotionEvent.ACTION_MOVE, finger(10f, 50f))
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(160f, 10f))

    assertThat(takeSamples())
        .containsExactly(
            "touch 2 buttons=1 content 10,50",
            "touch 2 cancel",
            "mouse 1 buttons=0 content 160,10",
        )
  }

  @Test
  fun scroll_takesAPenUntilItsLastButtonIsReleased() {
    val barrel = MotionEvent.BUTTON_STYLUS_PRIMARY
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f))
    send(MotionEvent.ACTION_DOWN, pen(10f, 10f), buttonState = barrel)
    startNativeGesture(parent)
    takeSamples()

    root.viewTreeObserver.dispatchOnPreDraw()
    send(MotionEvent.ACTION_UP, pen(10f, 30f), buttonState = barrel)
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 30f), buttonState = barrel)
    assertThat(takeSamples()).isEmpty()
    send(MotionEvent.ACTION_HOVER_MOVE, pen(10f, 30f))
    assertThat(takeSamples()).containsExactly("pen 2 buttons=0 box 10,30")

    // Now it goes away with its button pressed.
    send(MotionEvent.ACTION_DOWN, pen(10f, 30f), buttonState = barrel)
    startNativeGesture(parent)
    send(MotionEvent.ACTION_UP, pen(10f, 30f), buttonState = barrel)
    advanceTime(100)
    takeSamples()
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f))
    assertThat(takeSamples()).containsExactly("pen 3 buttons=0 box 10,10")
  }

  @Test
  fun newContact_isANewPressWhileAnOldButtonIsStillPressed() {
    val barrel = MotionEvent.BUTTON_STYLUS_PRIMARY
    send(MotionEvent.ACTION_HOVER_ENTER, pen(10f, 10f))
    send(MotionEvent.ACTION_DOWN, pen(10f, 10f), buttonState = barrel)
    startNativeGesture(parent)
    send(MotionEvent.ACTION_UP, pen(10f, 30f), buttonState = barrel)
    takeSamples()

    send(MotionEvent.ACTION_DOWN, pen(10f, 30f), buttonState = barrel)

    assertThat(takeSamples()).containsExactly("pen 3 buttons=3 box 10,30")
  }

  @Test
  fun cancelThatIsMadeUp_endsAllPressedPointersOfTheRootView() {
    val otherRoot = createRootView(20)
    send(MotionEvent.ACTION_HOVER_MOVE, mouse(10f, 10f))
    send(MotionEvent.ACTION_DOWN, finger(5f, 5f), rootView = otherRoot, deviceId = 7)
    send(MotionEvent.ACTION_DOWN, finger(10f, 10f))
    takeSamples()

    // `DrawerLayout` does this to its children when the drawer opens.
    val time = SystemClock.uptimeMillis()
    root.dispatchTouchEvent(MotionEvent.obtain(time, time, MotionEvent.ACTION_CANCEL, 0f, 0f, 0))

    assertThat(takeSamples()).containsExactly("touch 3 cancel")
  }

  // Touch action

  /** Drags a finger from the first position to the others. Returns whether a view took it. */
  private fun isTakenAfterDrag(
      vararg positions: Pair<Float, Float>,
      afterMove: () -> Unit = {},
  ): Boolean {
    takeSamples()
    val (x, y) = positions.first()
    send(MotionEvent.ACTION_DOWN, finger(x, y))
    for ((moveX, moveY) in positions.drop(1)) {
      send(MotionEvent.ACTION_MOVE, finger(moveX, moveY))
      afterMove()
    }
    val isTaken = takeSamples().any { it.endsWith("cancel") }
    send(MotionEvent.ACTION_CANCEL, finger(x, y))
    return isTaken
  }

  @Test
  fun touchActionNone_keepsAScrollViewFromScrolling() {
    val scrollView = addScrollView()
    assertThat(isTakenAfterDrag(100f to 150f, 100f to 100f)).isTrue()

    scrollView.scrollTo(0, 100)
    touchActions[scrollView.getChildAt(0).id] = emptySet()

    assertThat(isTakenAfterDrag(100f to 100f, 100f to 105f, 100f to 150f, 100f to 60f)).isFalse()
    assertThat(isTakenAfterDrag(100f to 100f, 150f to 100f, 100f to 60f)).isFalse()
    assertThat(scrollView.scrollY).isEqualTo(100)

    // At its end it can only scroll back.
    scrollView.scrollTo(0, 800)
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 150f)).isFalse()
    touchActions[scrollView.getChildAt(0).id] = setOf("left", "right")
    assertThat(isTakenAfterDrag(100f to 100f, 50f to 100f, 50f to 150f)).isFalse()
  }

  @Test
  fun touchAction_dependsOnTheDirectionInWhichTheFingerStarts() {
    val scrollView = addScrollView()
    scrollView.scrollTo(0, 100)
    touchActions[scrollView.getChildAt(0).id] = setOf("up", "down")
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 60f)).isTrue()
    assertThat(isTakenAfterDrag(100f to 100f, 50f to 100f, 50f to 60f)).isFalse()
    // A finger that only trembles has no direction yet.
    val slop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    assertThat(isTakenAfterDrag(100f to 100f, 100f + slop to 100f, 100f to 60f)).isTrue()
    // A view inside of the scroll view can let it scroll again.
    val allowScroll = { scrollView.requestDisallowInterceptTouchEvent(false) }
    assertThat(isTakenAfterDrag(100f to 100f, 50f to 100f, 100f to 50f, afterMove = allowScroll))
        .isFalse()

    // The content moves up when the finger moves down.
    touchActions[scrollView.getChildAt(0).id] = setOf("up")
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 150f)).isTrue()
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 50f, 100f to 150f)).isFalse()
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 50f, 100f to 150f, afterMove = allowScroll))
        .isFalse()
  }

  @Test
  fun touchAction_limitsEachViewByTheNodesInIt() {
    val outer = addScrollView()
    val inner =
        addView(
            outer.getChildAt(0) as ViewGroup,
            "inner",
            ReactHorizontalScrollView(context),
            0,
            0,
            200,
            200,
        )
    val content = addWideContent(inner)
    inner.scrollTo(100, 0)

    // The outer one can not move horizontally, so it does not matter that it may.
    touchActions[content.id] = setOf("left", "right")
    val slop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 100f + slop, 60f to 100f)).isTrue()
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 60f)).isFalse()
    assertThat(outer.scrollY).isEqualTo(0)

    // A drag in a direction that is allowed, which another view would follow later.
    inner.scrollTo(100, 0)
    touchActions[content.id] = setOf("up", "down")
    assertThat(isTakenAfterDrag(100f to 100f, 60f to 100f)).isFalse()
    assertThat(isTakenAfterDrag(100f to 100f, 60f to 50f)).isTrue()
    assertThat(inner.scrollX).isEqualTo(100)

    outer.scrollEnabled = false
    for (scrollX in listOf(0, 100, 800)) {
      inner.scrollTo(scrollX, 0)
      assertThat(isTakenAfterDrag(100f to 100f, 100f to 60f, 40f to 60f)).isFalse()
    }
  }

  @Test
  fun touchAction_asksAViewOnlyWhenTheFingerMovesAlongItsAxis() {
    // The view inside scrolls along the other axis, which is not allowed.
    val outer = addView(root, "outer", ReactHorizontalScrollView(context), 0, 0, 200, 200)
    val refreshed = addRefreshLayout(addWideContent(outer), ReactViewGroup(context))
    touchActions[refreshed.id] = setOf("left", "right", "down")
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 50f, 101f to 180f)).isFalse()
    root.removeView(outer)

    val inner = ReactHorizontalScrollView(context)
    val content = addWideContent(inner)
    addRefreshLayout(root, inner)
    touchActions[content.id] = setOf("up", "down")
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 50f, 40f to 101f)).isFalse()
  }

  @Test
  fun touchAction_doesNotLimitAViewInsideTheNode() {
    val scrollView = addScrollView()
    touchActions[SURFACE_ID] = emptySet()

    assertThat(isTakenAfterDrag(100f to 100f, 100f to 60f, 100f to 50f)).isTrue()
    assertThat(scrollView.scrollY).isGreaterThan(0)

    // A view that React does not know belongs to the closest node around it.
    val component = addView(root, "component", ReactViewGroup(context), 0, 0, 200, 200)
    val foreignView =
        addView(component, "foreign", ReactHorizontalScrollView(context), 0, 0, 200, 200)
    addWideContent(foreignView)
    names.remove(foreignView.id)
    eventEmitters.remove(foreignView.id)
    touchActions[SURFACE_ID] = setOf("up", "down")
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 60f, 40f to 60f)).isTrue()
  }

  @Test
  fun touchAction_isThatOfThePressAlsoForASecondPressOfAPen() {
    val scrollView = addScrollView()
    touchActions[scrollView.getChildAt(0).id] = setOf("up", "down")
    send(MotionEvent.ACTION_HOVER_ENTER, pen(100f, 100f))
    send(MotionEvent.ACTION_DOWN, pen(100f, 100f))
    send(MotionEvent.ACTION_MOVE, pen(50f, 100f))
    send(MotionEvent.ACTION_UP, pen(50f, 100f))
    takeSamples()

    send(MotionEvent.ACTION_DOWN, pen(100f, 100f))
    send(MotionEvent.ACTION_MOVE, pen(100f, 50f))

    assertThat(takeSamples().last()).isEqualTo("pen 2 cancel")
  }

  @Test
  fun touchActionNone_keepsAViewFromRefreshing() {
    val content = addRefreshLayout(root, ReactViewGroup(context))
    assertThat(isTakenAfterDrag(100f to 50f, 100f to 100f)).isTrue()

    touchActions[content.id] = emptySet()
    assertThat(isTakenAfterDrag(100f to 50f, 100f to 100f)).isFalse()

    // The content may move down, but this would move it up.
    touchActions[content.id] = setOf("down")
    assertThat(isTakenAfterDrag(100f to 100f, 100f to 50f, 100f to 180f)).isFalse()

    touchActions.clear()
    assertThat(isTakenAfterDrag(100f to 50f, 100f to 100f)).isTrue()
  }

  private companion object {
    private const val SURFACE_ID = 10
    private const val ACTION_SAMSUNG_PEN_DOWN = 211
    private const val FLAG_HOVER_EXIT_PENDING = 0x4
    private val ALL_DIRECTIONS = setOf("left", "right", "up", "down")
  }
}
