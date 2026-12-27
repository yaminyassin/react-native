# Shared Pointer Events Backend

[🏠 Home](../../../../../../../__docs__/README.md)

The Shared Pointer Events Backend turns the mouse, touch and pen input of a
platform into [W3C Pointer Events](https://www.w3.org/TR/pointerevents3/). It is
part of the React Native renderer and the same for every platform, like the
[Shared Animation Backend](../../animationbackend/__docs__/AnimationBackend.md)
is for animations.

The feature flag `enableSharedPointerEventsBackend` turns it on. Without it, a
platform dispatches pointer events the way it did before.

## 🚀 Usage

Applications use the API of the web: props like `onPointerDown`,
`addEventListener()`, `setPointerCapture()`, `getCoalescedEvents()` and the
style `touchAction`. Handlers get a `PointerEvent`.

Native code gets the same events on the UI thread, also while JavaScript is
busy, in an `EventListener` of the `UIManager`. This is how `Animated.event`
with the native driver works. What such a listener returns changes nothing for
JavaScript. Native code hears of every `pointermove` at once, so a
`pointerrawupdate` would tell it nothing new. It only gets one for a view that
has a listener for it in JavaScript. `Animated.attachNativeEvent()` is no such
listener: give it `onPointerMove`.

### Plugging in a platform

A platform says where a pointer is, what is under it and which of its buttons
are pressed. It never says that this is a `pointerdown`: all events, their order
and their targets follow from the samples.

```cpp
void onMouseInput(const MouseInput& input) {
  auto backend = uiManager->getPointerEventsBackend();
  if (backend == nullptr) {
    return; // The feature flag is off.
  }
  auto sample = PointerSample{};
  sample.event.pointerId = 1;
  sample.event.pointerType = "mouse";
  sample.event.buttons = input.pressedButtons;
  sample.event.clientPoint = input.positionInSurface;
  sample.event.screenPoint = input.positionOnScreen;
  sample.event.timeStamp = input.time;
  if (input.isInSurface) {
    auto hit = hitTest(input.positionInSurface);
    sample.target = hit.node != nullptr ? hit.node : backend->getRoot(surfaceId);
    sample.targetPoint = hit.positionInNode;
  }
  backend->handleSample(std::move(sample));
}
```

That is a complete mouse. A platform knows more than this:

- **The views under a resting mouse or pen change or scroll, or its window
  moves.** Send the last sample again, with where the pointer is in the surface
  and what is under it now, and without `coalescedEvents` and `predictedEvents`.
- **A pressed pointer moves.** Ask `needsTarget()`. When the answer is no, set
  `isTargetKnown` to false and do not look for the target. This only saves time.
- **A native view is about to scroll or zoom with a pressed pointer.** Ask
  `canPan()` or `canZoom()`, which know `touchAction`. The distance is along the
  axes of the surface. The root stands for the zoom of a whole window.
- **There is no more input from a pointer.** A native view scrolls with it, an
  alert opens, the system takes it away, a pen is too far away to be detected,
  or the mouse is disconnected. Send a sample with `isCancelled`, which only
  needs the identifier and the time. Then send nothing for this pointer until
  all its buttons are released.
- **A mouse comes in with a button that was pressed somewhere else.** Send
  nothing until it is released.
- **A modal has a window of its own.** `clientPoint` is the position in that
  window. The surface stays the same.
- **The pointer acts on what it touches, like a finger.** Set `isDirect`.
- **The pointer is gone when it is released, like a finger on a screen.** Set
  `canHover` to false.
- **The hardware has several readings for one frame.** Put all of them into
  `coalescedEvents`, the oldest first and the current one last. Each has the
  same buttons.
- **The hardware does not measure pressure.** Leave `pressure` as it is.
- **The hardware measures the orientation of a pen.** Set `altitudeAngle` and
  `azimuthAngle`. The specification says how to get them from `tiltX` and
  `tiltY`.
- **There is a touch screen.** Call `setMaxTouchPoints()` when the app starts.

The platform finds the target, because only the platform knows its native views:
how far they are scrolled, where an animation has moved them, what clips them
and which window is on top. The target is never the node that captured the
pointer, unless the pointer is over it. The event emitter of a view knows its
node (`getShadowNodeFamily()`).

A `<View>` that was flattened has no native view. The backend finds it at the
`targetPoint`, in the native view that the platform found. It does not find one
that lies over another native view, or in one with `pointerEvents="box-none"`.
The touches of React Native do not reach it there either. Give such a view
`collapsable={false}`.

The backend reads positions, like `offsetX`, from the shadow tree. So a view
that scrolled updates its state before the platform sends the last sample again.

Everything happens on the UI thread. `PointerEventsBackend.h` and
`PointerSample.h` are the whole interface.

## 📐 Design

```text
            Android, iOS, or a platform outside of this repository
                                  │
                                  │ handleSample()
                                  ▼
UI thread               PointerEventsBackend ───► native listeners
                                  │
                                  │ the same events, in the event queue
                                  ▼
JS thread               PointerEventsBackend ───► React, addEventListener()
```

There is one processor. `handleSample()` derives the events of a sample, and
native listeners hear them before it returns. JavaScript hears the same events
when the event queue gets to them, in their place among all other events.

### When JavaScript is late

In a browser, the next input waits until the handlers have run. In React Native
the UI thread goes on. So a handler of `pointerdown` can call
`setPointerCapture()`, or remove a view, when the moves after it have been
derived already. They would go to the wrong node.

This is why no event is final before JavaScript hears it. When JavaScript gets
to a sample, the backend derives its events again, with the same rules,
beginning with what JavaScript heard last. So JavaScript gets what a browser
would send, however late it is.

Only what was under the pointer stays what the platform said. When a node was
removed since, its nearest ancestor that is left takes its place.

What native listeners heard stays as it was. For them, a capture by JavaScript
begins with the next sample.

### What waits, and what does not

- An event that nothing in JavaScript listens to does not wake up JavaScript.
- Moves that wait are merged, like in a browser. `getCoalescedEvents()` has all
  of them. Presses, releases and cancels are never merged.
- After each event the microtasks run, like in a browser. So a promise can
  capture the pointer before the next event.

### What a move costs

Most of the input is moves, and the UI thread has other work to do. So a move
does as little as possible:

- To find what is under a pointer takes longer than everything else. While a
  node captures a finger that drags, nothing depends on it, unless a handler can
  still end the capture (`needsTarget()`). When something else ends it, like a
  timer, a move without a target is left out, and the next sample says where the
  pointer is.
- The backend remembers where the flattened views are in the view of the
  platform, and whether JavaScript listens to the moves of a node. It looks at
  the tree again when the tree or the listeners change.
- An event tells JavaScript how many of its targets can have a listener. The
  others are not visited.
- Each `Animated.event()` with the native driver renders its animation when it
  hears the move. When the target and nodes around it have one, there are
  several renders.

### The parts

| File                                   | What it knows                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `PointerSample.h`, `W3CPointerEvent.h` | What a platform reports, and what a listener gets                                        |
| `PointerEventsBackend.h`               | The interface, threads and the queue                                                     |
| `PointerEventRules.h`                  | The rules of the specification: which events a step has, in which order, for which nodes |
| `PointerEventTree.h`                   | The layout: offsets, flattened views and `touchAction`                                   |

### Differences to a browser

- `contextmenu` comes when the secondary button is pressed, like in browsers on
  macOS, Linux and Android. On Windows, they wait for the release. A long press
  and a click with the Control key send none.
- Two presses count as a double click when they are at most 500 ms and 10 points
  apart, whatever the settings of the system say.
- When a handler removes what is under the pointer, input that waited goes to
  the parent of the node. A browser looks again, and can find a node that was
  behind it.
- A tap on a node that a handler of `pointerdown` removes clicks nothing. Chrome
  clicks the parent then.
- When a timer ends the capture of a pointer just before JavaScript hears of a
  move, this move can be missing. The next one has the right target.
- When all listeners for `pointerrawupdate` were removed, the backend goes on as
  if there was one: a capture that a handler asks for can begin one move
  earlier.
- A handler that React adds to a node around the target while the event is on
  its way, with `flushSync()`, hears only the next event, like in React DOM.
- Compatibility mouse events, like `mousedown`, do not exist.
- The Event Timing API only reports pointer events that something listens to.
- `touchAction` limits what a platform can limit: on Android all views that
  scroll, on iOS the scroll views of React Native.
- When JavaScript is busy for long, it only hears of the last one of many nodes
  that a pointer crossed. Native listeners hear of all.

## 🔗 Relationship with other systems

### Part of

- [UI / Fabric](../../../../../../../__docs__/README.md)

### Used by this

- The event queue of the renderer, which gives the events their place.
- The shadow tree, for the layout and to know which nodes still exist.

### Uses this

- Android (`PointerSampler.kt`), iOS (`RCTPointerSampler.mm`) and
  [Fantom](../../../../../../../private/react-native-fantom/__docs__/README.md)
  (`FantomPointerInput.cpp`) send samples.
- The DOM APIs of JavaScript, for pointer capture and listeners.
- [Native Animated](../../animated/__docs__/NativeAnimated.md) listens to the
  events on the UI thread.
