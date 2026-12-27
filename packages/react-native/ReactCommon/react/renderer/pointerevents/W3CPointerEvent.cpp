/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "W3CPointerEvent.h"

#include <limits>
#include <numbers>

#include "PointerEventTree.h"

namespace facebook::react {

namespace {

/*
 * A function that returns a list of payloads. Few handlers ask for the lists,
 * and a pen can fill them with many events for each frame.
 */
jsi::Value createGetPayloads(
    jsi::Runtime& runtime,
    const char* name,
    const std::vector<W3CPointerEvent>& events) {
  if (events.empty()) {
    return jsi::Value::undefined();
  }
  auto getPayloads = [events](
                         jsi::Runtime& runtime,
                         const jsi::Value& /*thisValue*/,
                         const jsi::Value* /*arguments*/,
                         size_t /*count*/) -> jsi::Value {
    auto list = jsi::Array(runtime, events.size());
    for (size_t index = 0; index < events.size(); index++) {
      list.setValueAtIndex(runtime, index, events[index].asJSIValue(runtime));
    }
    return list;
  };
  auto function = jsi::Function::createFromHostFunction(
      runtime,
      jsi::PropNameID::forAscii(runtime, name),
      0,
      std::move(getPayloads));
  // The garbage collector does not see what the function holds: hundreds of
  // moves when JavaScript is late.
  function.setExternalMemoryPressure(
      runtime, events.size() * sizeof(W3CPointerEvent));
  return function;
}

} // namespace

W3CPointerEvent::W3CPointerEvent()
    : PointerEvent(), altitudeAngle(static_cast<Float>(std::numbers::pi / 2)) {
  width = 1;
  height = 1;
  pressure = std::numeric_limits<Float>::quiet_NaN();
}

Point W3CPointerEvent::getOffsetPoint() const {
  auto manager = uiManager.lock();
  return manager != nullptr
      ? facebook::react::getOffsetPoint(*manager, *target, clientPoint)
      : offsetPoint;
}

jsi::Value W3CPointerEvent::asJSIValue(jsi::Runtime& runtime) const {
  auto offset = getOffsetPoint();
  // `createPointerEventPayload.js` has the arguments in the same order.
  return runtime.global()
      .getPropertyAsFunction(runtime, "RN$createPointerEventPayload")
      .call(
          runtime,
          target->getTag(),
          timeStamp.toDOMHighResTimeStamp(),
          pointerId,
          pointerType,
          isPrimary,
          clientPoint.x,
          clientPoint.y,
          screenPoint.x,
          screenPoint.y,
          offset.x,
          offset.y,
          movement.x,
          movement.y,
          width,
          height,
          pressure,
          tangentialPressure,
          tiltX,
          tiltY,
          twist,
          altitudeAngle,
          azimuthAngle,
          persistentDeviceId,
          button,
          buttons,
          detail,
          ctrlKey,
          shiftKey,
          altKey,
          metaKey,
          listeningTargetCount,
          relatedTarget != nullptr ? relatedTarget->getInstanceHandle(runtime)
                                   : jsi::Value::undefined(),
          target->getSurfaceId(),
          !isForDocument,
          createGetPayloads(runtime, "getCoalescedEvents", coalescedEvents),
          createGetPayloads(runtime, "getPredictedEvents", predictedEvents));
}

std::optional<double> W3CPointerEvent::extractValue(
    const std::vector<std::string>& path) const {
  if (path.size() != 1) {
    return std::nullopt;
  }
  const auto& name = path[0];
  if (name == "clientX" || name == "pageX" || name == "x") {
    return clientPoint.x;
  }
  if (name == "clientY" || name == "pageY" || name == "y") {
    return clientPoint.y;
  }
  if (name == "screenX") {
    return screenPoint.x;
  }
  if (name == "screenY") {
    return screenPoint.y;
  }
  if (name == "offsetX") {
    return getOffsetPoint().x;
  }
  if (name == "offsetY") {
    return getOffsetPoint().y;
  }
  if (name == "movementX") {
    return movement.x;
  }
  if (name == "movementY") {
    return movement.y;
  }
  if (name == "pressure") {
    return pressure;
  }
  if (name == "tangentialPressure") {
    return tangentialPressure;
  }
  if (name == "tiltX") {
    return tiltX;
  }
  if (name == "tiltY") {
    return tiltY;
  }
  if (name == "twist") {
    return twist;
  }
  if (name == "altitudeAngle") {
    return altitudeAngle;
  }
  if (name == "azimuthAngle") {
    return azimuthAngle;
  }
  if (name == "width") {
    return width;
  }
  if (name == "height") {
    return height;
  }
  if (name == "button") {
    return button;
  }
  if (name == "buttons") {
    return buttons;
  }
  if (name == "detail") {
    return detail;
  }
  if (name == "pointerId") {
    return pointerId;
  }
  if (name == "persistentDeviceId") {
    return persistentDeviceId;
  }
  if (name == "timeStamp") {
    return timeStamp.toDOMHighResTimeStamp();
  }
  return std::nullopt;
}

} // namespace facebook::react
