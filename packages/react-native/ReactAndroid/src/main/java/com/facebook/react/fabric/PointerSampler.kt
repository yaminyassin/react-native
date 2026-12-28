/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric

import android.os.Build
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewParent
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityManager
import androidx.annotation.UiThread
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.fabric.PointerSampleReceiver.Companion.POINTER_TYPE_MOUSE
import com.facebook.react.fabric.PointerSampleReceiver.Companion.POINTER_TYPE_PEN
import com.facebook.react.fabric.PointerSampleReceiver.Companion.POINTER_TYPE_TOUCH
import com.facebook.react.fabric.PointerSampleReceiver.Companion.READING_SIZE
import com.facebook.react.fabric.events.EventEmitterWrapper
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.TouchTargetHelper
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.PointerInputHandler
import com.facebook.react.views.scroll.ReactAccessibleScrollView
import com.facebook.react.views.swiperefresh.ReactSwipeRefreshLayout
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Turns the [MotionEvent]s of root views into samples for the shared pointer events backend: where
 * a pointer is, what is under it, and which of its buttons are pressed.
 *
 * This is where everything belongs that is special about the input of Android. It knows nothing
 * about the events of the W3C specification. All root views share it, because a mouse can move from
 * one to another.
 */
@UiThread
internal class PointerSampler(
    private val getReceiver: () -> PointerSampleReceiver?,
    private val getEventEmitter:
        (surfaceId: Int, view: View, reactTag: Int) -> EventEmitterWrapper?,
) : PointerInputHandler {
  /**
   * A pointer on a root view, from the moment it appears until it is gone.
   *
   * @param id `PointerEvent.pointerId`
   * @param motionEventId the id of the pointer in the events of its device
   */
  private inner class Pointer(
      var rootView: ViewGroup,
      val id: Int,
      val type: Int,
      val isDirect: Boolean,
      var deviceId: Int,
      val motionEventId: Int,
  ) : View.OnAttachStateChangeListener, ViewTreeObserver.OnPreDrawListener {
    val surfaceId: Int = UIManagerHelper.getSurfaceId(rootView)

    /** Whether its device measures the pressure. All others report 1 for every touch. */
    var hasPressure = deviceId to type in pressureDevices

    /** The position in the root view, in pixels. */
    var x = 0f
    var y = 0f

    /** Where the root view was on the screen then. Only known when the pointer can hover. */
    val rootLocation = IntArray(2)
    var buttons = 0
    var metaState = 0
    val lastReading = DoubleArray(READING_SIZE)

    var hasHovered = false

    /** Whether the pointer is still there when it touches nothing. */
    val canHover: Boolean
      get() = type == POINTER_TYPE_MOUSE || hasHovered

    /** Null when the pointer does not touch anything, or no main button of the mouse is pressed. */
    var press: Press? = null

    /**
     * Whether something else uses the pointer, like a scroll. The root view still gets its events,
     * but the backend does not until all buttons are released.
     */
    var isTaken = false
    var gestureView: View? = null

    var isEndScheduled = false
    val scheduledEnd = Runnable {
      // The specification cancels a pen that is too far away from the screen to be detected.
      end(this, isCancelled = buttons != 0 || type == POINTER_TYPE_PEN)
    }

    fun attach() {
      rootView.addOnAttachStateChangeListener(this)
      rootView.viewTreeObserver.addOnPreDrawListener(this)
    }

    fun detach() {
      rootView.removeOnAttachStateChangeListener(this)
      rootView.viewTreeObserver.removeOnPreDrawListener(this)
    }

    /**
     * What is under the pointer can be something else now, for example because it scrolled, or
     * because the window moved.
     */
    override fun onPreDraw(): Boolean {
      if (getReceiver() == null) {
        // React Native has stopped, for example to reload.
        forget(this)
      } else if (canHover && !isTaken) {
        val (oldRootX, oldRootY) = rootLocation
        rootView.getLocationOnScreen(rootLocation)
        x += oldRootX - rootLocation[0]
        y += oldRootY - rootLocation[1]
        submitWithoutInput(this)
      }
      return true
    }

    override fun onViewAttachedToWindow(view: View) = Unit

    override fun onViewDetachedFromWindow(view: View) = end(this)
  }

  /**
   * @param downTime [MotionEvent.getDownTime]
   * @param x the position in the root view, in pixels
   */
  private class Press(val downTime: Long, val x: Float, val y: Float) {
    /** How far the pointer had moved when its direction became known. */
    var startX = 0f
    var startY = 0f

    /**
     * The views around the press with the tags of their nodes, the outermost first. Empty when
     * `touchAction` lets all of them scroll.
     */
    var limitedViews: List<Pair<View, Int>> = emptyList()
  }

  /** The devices that have measured the pressure of a type of pointer. */
  private val pressureDevices = HashSet<Pair<Int, Int>>()

  private val pointers = ArrayList<Pointer>()
  private var lastPointerId = MOUSE_POINTER_ID

  // Reused for every event.
  private var readings = DoubleArray(4 * READING_SIZE)

  /** Where a pointer is in the view that was found last, in pixels. */
  private val coordinates = FloatArray(2)

  override fun handleMotionEvent(rootView: ViewGroup, event: MotionEvent, isCapture: Boolean) {
    val action = getAction(event)
    if (action != MotionEvent.ACTION_CANCEL && isTouchpadGesture(event)) {
      // The mouse rests while two fingers scroll, although the system says that it is gone. It
      // hovers again after that, if it is still here.
      findMouse(event)?.let { if (action == MotionEvent.ACTION_UP) scheduleEnd(it) else keep(it) }
      return
    }
    when (action) {
      MotionEvent.ACTION_DOWN ->
          // It comes a second time when no view in the root view wants it. The action that Samsung
          // has for a pen with a pressed button comes only then.
          if (isCapture || event.actionMasked != MotionEvent.ACTION_DOWN) {
            // What is still pressed has lost its release.
            endPressedPointers(rootView, event)
            press(rootView, event, event.actionIndex)
          }
      MotionEvent.ACTION_POINTER_DOWN -> press(rootView, event, event.actionIndex)
      MotionEvent.ACTION_MOVE ->
          for (index in 0 until event.pointerCount) {
            move(rootView, event, index)
          }
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_POINTER_UP -> release(rootView, event, event.actionIndex)
      MotionEvent.ACTION_CANCEL -> {
        endPressedPointers(rootView, event)
        // The system can take over a gesture on a touchpad. The mouse can be somewhere else then.
        findMouse(event)?.let { scheduleEnd(it) }
      }
      // When a view in the root view handles these, the root view gets other ones for itself.
      MotionEvent.ACTION_HOVER_ENTER,
      MotionEvent.ACTION_HOVER_MOVE ->
          if (isCapture) {
            hover(rootView, event)
          }
      MotionEvent.ACTION_HOVER_EXIT ->
          if (isCapture) {
            stopHovering(rootView, event)
          }
    }
  }

  override fun handleNativeGesture(rootView: ViewGroup, view: View, event: MotionEvent) {
    for (pointer in pointers.toList()) {
      if (
          isPressed(pointer, rootView, event) &&
              (event.deviceId == NO_DEVICE_ID || event.findPointerIndex(pointer.motionEventId) >= 0)
      ) {
        take(pointer, view)
      }
    }
  }

  override fun cancelPresses() {
    for (pointer in pointers.filter { it.press != null }) {
      take(pointer, null)
    }
  }

  private fun press(rootView: ViewGroup, event: MotionEvent, index: Int) {
    val press = Press(event.downTime, event.getX(index), event.getY(index))
    val pressedView = findView(rootView, press.x, press.y) ?: return
    // Each contact is a new press, also while a button of an old one is still pressed.
    findPointer(event, index)?.takeIf { it.isTaken }?.let { end(it) }
    val pointer = findOrAddPointer(rootView, event, index)
    pointer.press = press

    val views = generateSequence(pressedView) { it.parent as? View }.toList().asReversed()
    val gestureView = pointers.firstNotNullOfOrNull { it.gestureView?.takeIf(views::contains) }
    if (gestureView != null) {
      // Another finger on a view that scrolls belongs to the scroll.
      take(pointer, gestureView)
      return
    }
    send(pointer, event, index)

    if (getReceiver()?.canPan(pointer.id, pointer.surfaceId, 0f, 0f) == false) {
      var tag = pointer.surfaceId
      press.limitedViews =
          views.map { view ->
            if (getEventEmitter(pointer.surfaceId, view, view.id) != null) {
              tag = view.id
            }
            view to tag
          }
    }
  }

  private fun move(rootView: ViewGroup, event: MotionEvent, index: Int) {
    val pointer = findPointer(event, index) ?: return
    val press = pointer.press ?: return
    if (isPressed(pointer, rootView, event) && !pointer.isTaken) {
      if (press.limitedViews.isNotEmpty()) {
        limitScrolling(pointer, press, event.getX(index) - press.x, event.getY(index) - press.y)
      }
      send(pointer, event, index)
    }
  }

  private fun release(rootView: ViewGroup, event: MotionEvent, index: Int) {
    val pointer = findPointer(event, index) ?: return
    if (!isPressed(pointer, rootView, event)) {
      return
    }
    pointer.press = null
    if (pointer.isTaken || event.flags and FLAG_CANCELED != 0) {
      take(pointer, null)
      scheduleEnd(pointer)
    } else {
      if (pointer.canHover) {
        // The system says next that the pointer hovers, if it still does.
        scheduleEnd(pointer)
      } else {
        // The backend knows that the pointer is gone after this.
        forget(pointer)
      }
      send(pointer, event, index)
    }
  }

  private fun hover(rootView: ViewGroup, event: MotionEvent) {
    if (event.flags and FLAG_HOVER_EXIT_PENDING != 0) {
      // The pointer is on another view now. The system tells the old one last.
      return
    }
    for (index in 0 until event.pointerCount) {
      val type = getPointerType(event, index)
      if (type == POINTER_TYPE_TOUCH && isExploredByTouch(rootView)) {
        // A screen reader reports the finger on the screen like this. In other cases it is one that
        // a headset tracks.
        continue
      }
      if (
          findPointer(event, index)?.rootView !== rootView &&
              findView(rootView, event.getX(index), event.getY(index)) == null
      ) {
        // It is on a root view inside of this one.
        continue
      }
      val pointer = findOrAddPointer(rootView, event, index)
      if (type == POINTER_TYPE_MOUSE && !pointer.hasHovered && pointer.buttons == 0) {
        // When it is pressed, that was somewhere else.
        pointer.isTaken = true
      }
      pointer.hasHovered = true
      send(pointer, event, index)
    }
  }

  private fun stopHovering(rootView: ViewGroup, event: MotionEvent) {
    for (index in 0 until event.pointerCount) {
      val pointer = findPointer(event, index) ?: continue
      if (
          pointer.rootView !== rootView ||
              pointer.press != null ||
              // Another device moves the mouse now.
              pointer.deviceId != event.deviceId
      ) {
        continue
      }
      if (isInside(rootView, event.getX(index), event.getY(index))) {
        // This comes before every press too.
        scheduleEnd(pointer)
      } else {
        end(pointer)
      }
    }
  }

  // Pointers

  private fun findPointer(event: MotionEvent, index: Int): Pointer? {
    val type = getPointerType(event, index)
    return pointers.find {
      if (it.type == POINTER_TYPE_MOUSE) {
        // There is one mouse pointer, no matter how many mice move it.
        type == POINTER_TYPE_MOUSE
      } else {
        it.deviceId == event.deviceId &&
            it.motionEventId == event.getPointerId(index) &&
            // A device can find out during a press that a finger is a pen.
            (it.type == type || it.press?.downTime == event.downTime)
      }
    }
  }

  /** The mouse, if this device was the last one to move it. */
  private fun findMouse(event: MotionEvent): Pointer? =
      pointers.find { it.type == POINTER_TYPE_MOUSE && it.deviceId == event.deviceId }

  /** Finds a pointer that is not pressed, or adds a new one. */
  private fun findOrAddPointer(rootView: ViewGroup, event: MotionEvent, index: Int): Pointer {
    findPointer(event, index)?.let {
      if (it.press == null && it.surfaceId == UIManagerHelper.getSurfaceId(rootView)) {
        keep(it)
        it.deviceId = event.deviceId
        if (it.rootView !== rootView) {
          // A modal has a root view of its own.
          it.detach()
          it.rootView = rootView
          it.attach()
        }
        return it
      }
      // It was on another surface, or has lost its release.
      end(it)
    }
    val type = getPointerType(event, index)
    val pointer =
        Pointer(
            rootView,
            id = if (type == POINTER_TYPE_MOUSE) MOUSE_POINTER_ID else ++lastPointerId,
            type,
            isDirect =
                type == POINTER_TYPE_TOUCH ||
                    type == POINTER_TYPE_PEN && !isExternalTablet(event.device),
            deviceId = event.deviceId,
            motionEventId = event.getPointerId(index),
        )
    pointers.add(pointer)
    pointer.attach()
    return pointer
  }

  /** Whether an event can be about a pointer that is pressed on a root view. */
  private fun isPressed(pointer: Pointer, rootView: ViewGroup, event: MotionEvent): Boolean =
      pointer.press != null &&
          pointer.rootView === rootView &&
          (pointer.deviceId == event.deviceId || event.deviceId == NO_DEVICE_ID)

  private fun endPressedPointers(rootView: ViewGroup, event: MotionEvent) {
    for (pointer in pointers.toList()) {
      if (isPressed(pointer, rootView, event)) {
        end(pointer)
      }
    }
  }

  /** Something else uses the pointer from now on, like the scroll of a view. */
  private fun take(pointer: Pointer, view: View?) {
    pointer.gestureView = view
    if (!pointer.isTaken) {
      pointer.isTaken = true
      submitWithoutInput(pointer, isGone = true, isCancelled = true)
    }
  }

  private fun end(pointer: Pointer, isCancelled: Boolean = pointer.buttons != 0) {
    if (forget(pointer) && !pointer.isTaken) {
      submitWithoutInput(pointer, isGone = true, isCancelled = isCancelled)
    }
  }

  private fun forget(pointer: Pointer): Boolean {
    pointer.detach()
    return pointers.remove(pointer)
  }

  /**
   * Ends a pointer unless more input follows soon. The system does not say whether a pointer that
   * stops to hover is gone, or about to be pressed.
   */
  private fun scheduleEnd(pointer: Pointer) {
    pointer.isEndScheduled = true
    UiThreadUtil.runOnUiThread(pointer.scheduledEnd, END_DELAY_MS)
  }

  private fun keep(pointer: Pointer) {
    if (pointer.isEndScheduled) {
      pointer.isEndScheduled = false
      UiThreadUtil.removeOnUiThread(pointer.scheduledEnd)
    }
  }

  // Touch action

  /**
   * Keeps views from scrolling with a pressed pointer where `touchAction` does not allow it.
   *
   * Android asks the views around the press before each move whether they take the pointer over,
   * the outermost one first. A view that scrolls does as soon as the pointer moved far enough along
   * its axis.
   *
   * @param x how far the pointer moved since it was pressed
   */
  private fun limitScrolling(pointer: Pointer, press: Press, x: Float, y: Float) {
    val receiver = getReceiver() ?: return
    val touchSlop = ViewConfiguration.get(pointer.rootView.context).scaledTouchSlop
    val isFarX = abs(x) > touchSlop
    val isFarY = abs(y) > touchSlop
    if (!isFarX && !isFarY) {
      return
    }
    if (press.startX == 0f && press.startY == 0f) {
      press.startX = x
      press.startY = y
    }
    // As in browsers, the direction in which a pointer starts to move counts for the whole press.
    val canStart = receiver.canPan(pointer.id, pointer.surfaceId, press.startX, press.startY)

    var lastBlocked = -1
    for ((index, viewAndTag) in press.limitedViews.withIndex()) {
      val (view, tag) = viewAndTag
      val isAllowed =
          when {
            !canStart -> receiver.canPan(pointer.id, tag, press.startX, press.startY)
            isFarX && (view.canScrollHorizontally(1) || view.canScrollHorizontally(-1)) ->
                receiver.canPan(pointer.id, tag, x, 0f)
            isFarY && scrollsVertically(view, y) -> receiver.canPan(pointer.id, tag, 0f, y)
            else -> continue
          }
      if (isAllowed) {
        // This view takes the pointer over, or nothing limits it and the views in it.
        break
      }
      lastBlocked = index
    }
    // For each move and each view, because one of them can have allowed it again.
    for (index in lastBlocked downTo 0) {
      val view = press.limitedViews[index].first
      (view as? ViewParent)?.requestDisallowInterceptTouchEvent(true)
      (view as? ReactSwipeRefreshLayout)?.isRefreshDisallowed = true
    }
  }

  /** Whether a view takes a pointer over that moves up or down. */
  private fun scrollsVertically(view: View, y: Float): Boolean =
      when {
        view is ReactSwipeRefreshLayout -> y > 0
        view is ReactAccessibleScrollView && !view.scrollEnabled -> false
        else -> view.canScrollVertically(1) || view.canScrollVertically(-1)
      }

  // Samples

  /** Sends what an event says about a pointer. */
  private fun send(pointer: Pointer, event: MotionEvent, index: Int) {
    val buttons = getButtons(pointer, event, index)
    if (pointer.isTaken && buttons != 0) {
      return
    }
    pointer.isTaken = false
    pointer.metaState = event.metaState
    if (pointer.canHover) {
      pointer.rootView.getLocationOnScreen(pointer.rootLocation)
    }
    val haveButtonsChanged = buttons != pointer.buttons
    pointer.buttons = buttons
    if (haveButtonsChanged && event.historySize > 0) {
      // They changed with the oldest reading. The others are moves after that.
      submit(pointer, event, index, lastIndex = 0)
      if (pointer.isTaken || pointer !in pointers) {
        // Because of a native listener.
        return
      }
    }
    submit(pointer, event, index, lastIndex = event.historySize)
  }

  /**
   * Submits the readings of an event that are new.
   *
   * @param lastIndex the last one in the history, [MotionEvent.getHistorySize] for the current one
   */
  private fun submit(pointer: Pointer, event: MotionEvent, index: Int, lastIndex: Int) {
    val maxSize = (lastIndex + 1) * READING_SIZE
    if (readings.size < maxSize) {
      readings = DoubleArray(2 * maxSize)
    }
    var size = 0
    for (historyIndex in 0..lastIndex) {
      writeReading(pointer, event, index, historyIndex, size)
      // An event also has the fingers that rested while another one moved.
      if (isNew(pointer, size)) {
        readings.copyInto(pointer.lastReading, 0, size, size + READING_SIZE)
        size += READING_SIZE
      }
    }
    // The buttons can change without a new position.
    submit(pointer, readings, maxOf(size / READING_SIZE, 1))
  }

  /** Whether more than the time of a reading is another one than in the last reading. */
  private fun isNew(pointer: Pointer, offset: Int): Boolean {
    for (index in 1 until READING_SIZE) {
      // The pressure can be NaN, which is not equal to itself.
      if (readings[offset + index].toRawBits() != pointer.lastReading[index].toRawBits()) {
        return true
      }
    }
    return false
  }

  /** Submits something that happened to a pointer without input from its device. */
  private fun submitWithoutInput(
      pointer: Pointer,
      isGone: Boolean = false,
      isCancelled: Boolean = false,
  ) {
    val dipsPerPixel = 1.0 / PixelUtil.getDisplayMetricDensity()
    pointer.lastReading[0] = SystemClock.uptimeMillis().toDouble()
    pointer.lastReading[1] = pointer.x * dipsPerPixel
    pointer.lastReading[2] = pointer.y * dipsPerPixel
    submit(pointer, pointer.lastReading, 1, isGone, isCancelled)
  }

  private fun submit(
      pointer: Pointer,
      readings: DoubleArray,
      readingCount: Int,
      isGone: Boolean = false,
      isCancelled: Boolean = false,
  ) {
    val receiver = getReceiver() ?: return
    val dipsPerPixel = 1 / PixelUtil.getDisplayMetricDensity()
    fun submit(view: View?, isTargetKnown: Boolean): Boolean =
        receiver.handlePointerSample(
            pointer.surfaceId,
            target = view?.let { findEventEmitter(pointer, it) },
            targetX = coordinates[0] * dipsPerPixel,
            targetY = coordinates[1] * dipsPerPixel,
            isInSurface = view != null,
            isTargetKnown,
            pointer.isDirect,
            pointer.canHover,
            isCancelled,
            pointer.id,
            pointer.type,
            pointer.buttons,
            pointer.metaState,
            readings,
            readingCount,
        )

    if (isGone) {
      submit(view = null, isTargetKnown = true)
    } else if (pointer.press == null || !submit(view = null, isTargetKnown = false)) {
      // To find what is under a pointer takes longer than all the rest, and most drags do not need
      // it.
      submit(findView(pointer.rootView, pointer.x, pointer.y), isTargetKnown = true)
    }
  }

  /** Writes a reading as [PointerSampleReceiver.handlePointerSample] describes it. */
  private fun writeReading(
      pointer: Pointer,
      event: MotionEvent,
      index: Int,
      historyIndex: Int,
      offset: Int,
  ) {
    val isCurrent = historyIndex == event.historySize
    fun getValue(axis: Int): Float =
        if (isCurrent) event.getAxisValue(axis, index)
        else event.getHistoricalAxisValue(axis, index, historyIndex)

    readings[offset] =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          val time =
              if (isCurrent) event.eventTimeNanos
              else event.getHistoricalEventTimeNanos(historyIndex)
          time / 1e6
        } else {
          val time = if (isCurrent) event.eventTime else event.getHistoricalEventTime(historyIndex)
          time.toDouble()
        }

    val dipsPerPixel = 1.0 / PixelUtil.getDisplayMetricDensity()
    pointer.x = getValue(MotionEvent.AXIS_X)
    pointer.y = getValue(MotionEvent.AXIS_Y)
    readings[offset + 1] = pointer.x * dipsPerPixel
    readings[offset + 2] = pointer.y * dipsPerPixel
    readings[offset + 3] = (pointer.x + event.rawX - event.x) * dipsPerPixel
    readings[offset + 4] = (pointer.y + event.rawY - event.y) * dipsPerPixel

    // A mouse has no contact with the screen, and only a pen has angles.
    var width = 1.0
    var height = 1.0
    var pressure = Float.NaN
    var altitude = PI / 2
    var azimuth = 0.0
    if (pointer.type != POINTER_TYPE_MOUSE) {
      val orientation = getValue(MotionEvent.AXIS_ORIENTATION)
      val major = getValue(MotionEvent.AXIS_TOUCH_MAJOR)
      if (major > 0) {
        // The box around an ellipse. An orientation of 0 is a vertical major axis.
        val minor = getValue(MotionEvent.AXIS_TOUCH_MINOR).takeIf { it > 0 } ?: major
        width = hypot(major * sin(orientation), minor * cos(orientation)) * dipsPerPixel
        height = hypot(major * cos(orientation), minor * sin(orientation)) * dipsPerPixel
      }
      val measured = getValue(MotionEvent.AXIS_PRESSURE)
      if (measured > 0 && measured < 1 && !pointer.hasPressure) {
        pointer.hasPressure = true
        pressureDevices.add(pointer.deviceId to pointer.type)
      }
      if (pointer.hasPressure) {
        pressure = measured.coerceIn(0f, 1f)
      }
      if (pointer.type == POINTER_TYPE_PEN) {
        // Android: 0 is perpendicular to the screen, and 0 points up.
        // W3C: 0 is parallel to the screen, and 0 points to the right.
        altitude = PI / 2 - getValue(MotionEvent.AXIS_TILT)
        azimuth = orientation + PI / 2
        if (azimuth < 0) {
          azimuth += 2 * PI
        }
      }
    }
    readings[offset + 5] = width
    readings[offset + 6] = height
    readings[offset + 7] = pressure.toDouble()
    readings[offset + 8] = altitude
    readings[offset + 9] = azimuth
  }

  // Views

  private fun isInside(view: View, x: Float, y: Float): Boolean =
      x >= 0 && y >= 0 && x < view.width && y < view.height

  /**
   * Finds the deepest view at a point, and where the point is in it.
   *
   * @return null outside of the root view, and in another one inside of it, which gets the same
   *   input
   */
  private fun findView(rootView: ViewGroup, x: Float, y: Float): View? {
    if (!isInside(rootView, x, y)) {
      return null
    }
    val deepestView = TouchTargetHelper.findTargetView(x, y, rootView, coordinates)
    var view = deepestView
    while (view !== rootView) {
      if (view == null || view is RootView) {
        return null
      }
      view = view.parent as? View
    }
    return deepestView
  }

  /**
   * Finds the deepest node at a point, and where the point is in it.
   *
   * @param deepestView the result of [findView]
   * @return null when it is the root
   */
  private fun findEventEmitter(pointer: Pointer, deepestView: View): EventEmitterWrapper? {
    var view = deepestView
    while (view !== pointer.rootView) {
      if (view.id > 0) {
        val tag = TouchTargetHelper.getTouchTargetForView(view, coordinates[0], coordinates[1])
        // Not every part of a text has an event emitter.
        val eventEmitter =
            getEventEmitter(pointer.surfaceId, view, tag)
                ?: getEventEmitter(pointer.surfaceId, view, view.id)
        if (eventEmitter != null) {
          return eventEmitter
        }
      }
      // It is not a view of React Native. A library can add some, also with identifiers of its own.
      val parent = view.parent as? View ?: break
      if (!view.matrix.isIdentity) {
        view.matrix.mapPoints(coordinates)
      }
      coordinates[0] += view.left - parent.scrollX
      coordinates[1] += view.top - parent.scrollY
      view = parent
    }
    return null
  }

  // Motion events

  private fun getButtons(pointer: Pointer, event: MotionEvent, index: Int): Int {
    val state = event.buttonState
    val isPressed = pointer.press != null
    return when (pointer.type) {
      POINTER_TYPE_MOUSE -> {
        // The bits are those of `MouseEvent.buttons`. The ones on the side do not press a pointer.
        val buttons = state and (if (isPressed) MOUSE_BUTTONS else MOUSE_SIDE_BUTTONS)
        if (isPressed && buttons == 0) MotionEvent.BUTTON_PRIMARY else buttons
      }
      POINTER_TYPE_PEN -> {
        var buttons = 0
        if (isPressed) {
          val isEraser = event.getToolType(index) == MotionEvent.TOOL_TYPE_ERASER
          buttons = if (isEraser) ERASER_BUTTON else MotionEvent.BUTTON_PRIMARY
        }
        if (state and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_SECONDARY) != 0) {
          buttons = buttons or MotionEvent.BUTTON_SECONDARY
        }
        if (state and (MotionEvent.BUTTON_STYLUS_SECONDARY or MotionEvent.BUTTON_TERTIARY) != 0) {
          buttons = buttons or MotionEvent.BUTTON_TERTIARY
        }
        buttons
      }
      else -> if (isPressed) MotionEvent.BUTTON_PRIMARY else 0
    }
  }

  private fun getAction(event: MotionEvent): Int =
      when (val action = event.actionMasked) {
        ACTION_SAMSUNG_PEN_DOWN -> MotionEvent.ACTION_DOWN
        ACTION_SAMSUNG_PEN_UP -> MotionEvent.ACTION_UP
        ACTION_SAMSUNG_PEN_MOVE -> MotionEvent.ACTION_MOVE
        ACTION_SAMSUNG_PEN_CANCEL -> MotionEvent.ACTION_CANCEL
        else -> action
      }

  private fun getPointerType(event: MotionEvent, index: Int): Int {
    val toolType = event.getToolType(index)
    return when {
      toolType == MotionEvent.TOOL_TYPE_STYLUS || toolType == MotionEvent.TOOL_TYPE_ERASER ->
          POINTER_TYPE_PEN
      // The fingers on a touchpad move the mouse pointer.
      toolType == MotionEvent.TOOL_TYPE_MOUSE || event.isFromSource(InputDevice.SOURCE_MOUSE) ->
          POINTER_TYPE_MOUSE
      else -> POINTER_TYPE_TOUCH
    }
  }

  private fun isTouchpadGesture(event: MotionEvent): Boolean =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
          event.classification >= MotionEvent.CLASSIFICATION_TWO_FINGER_SWIPE

  /** Whether a screen reader reads what is under a finger. */
  private fun isExploredByTouch(view: View): Boolean =
      view.context.getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled ==
          true

  /** Whether a pen moves a pointer on a screen that it does not touch. */
  private fun isExternalTablet(device: InputDevice?): Boolean =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
          device != null &&
          device.isExternal &&
          !device.supportsSource(InputDevice.SOURCE_TOUCHSCREEN)

  private companion object {
    private const val MOUSE_POINTER_ID = 1

    private const val MOUSE_SIDE_BUTTONS = MotionEvent.BUTTON_BACK or MotionEvent.BUTTON_FORWARD
    private const val MOUSE_BUTTONS =
        MotionEvent.BUTTON_PRIMARY or
            MotionEvent.BUTTON_SECONDARY or
            MotionEvent.BUTTON_TERTIARY or
            MOUSE_SIDE_BUTTONS

    /** `PointerEvent.buttons` of the eraser of a pen. */
    private const val ERASER_BUTTON = 32

    /** An event that was made up, for example by a library to report a gesture. */
    private const val NO_DEVICE_ID = 0

    /** [MotionEvent.FLAG_CANCELED], which is public since API 33. */
    private const val FLAG_CANCELED = 0x20

    /** `MotionEvent.FLAG_HOVER_EXIT_PENDING`, which is not public. */
    private const val FLAG_HOVER_EXIT_PENDING = 0x4

    private const val END_DELAY_MS = 50L

    // The actions of a Samsung pen that touches the screen while its button is pressed.
    private const val ACTION_SAMSUNG_PEN_DOWN = 211
    private const val ACTION_SAMSUNG_PEN_UP = 212
    private const val ACTION_SAMSUNG_PEN_MOVE = 213
    private const val ACTION_SAMSUNG_PEN_CANCEL = 214
  }
}
