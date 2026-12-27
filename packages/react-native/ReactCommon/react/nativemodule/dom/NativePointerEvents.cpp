/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "NativePointerEvents.h"

#include <react/renderer/pointerevents/PointerEventsBackend.h>
#include <react/renderer/uimanager/UIManagerBinding.h>

#ifdef RN_DISABLE_OSS_PLUGIN_HEADER
#include "Plugins.h"
#endif

std::shared_ptr<facebook::react::TurboModule> NativePointerEventsModuleProvider(
    std::shared_ptr<facebook::react::CallInvoker> jsInvoker) {
  return std::make_shared<facebook::react::NativePointerEvents>(
      std::move(jsInvoker));
}

namespace facebook::react {

namespace {

/*
 * `nullptr` while React Native stops.
 */
std::shared_ptr<PointerEventsBackend> getBackend(jsi::Runtime& runtime) {
  return UIManagerBinding::getBinding(runtime)
      ->getUIManager()
      .getPointerEventsBackend();
}

std::shared_ptr<const ShadowNodeFamily> getFamily(
    const std::optional<std::shared_ptr<const ShadowNode>>& shadowNode) {
  return shadowNode.has_value() ? (*shadowNode)->getFamilyShared() : nullptr;
}

} // namespace

NativePointerEvents::NativePointerEvents(std::shared_ptr<CallInvoker> jsInvoker)
    : NativePointerEventsCxxSpec(std::move(jsInvoker)) {}

void NativePointerEvents::addEventListener(
    jsi::Runtime& rt,
    jsi::Value nativeNodeReference,
    const std::string& eventName) {
  if (auto backend = getBackend(rt)) {
    // `window` and the documents have no node of their own.
    auto shadowNode = nativeNodeReference.isObject()
        ? Bridging<std::shared_ptr<const ShadowNode>>::fromJs(
              rt, nativeNodeReference)
        : nullptr;
    backend->addEventListener(
        shadowNode != nullptr ? shadowNode->getFamilyShared() : nullptr,
        eventName);
  }
}

bool NativePointerEvents::hasPointerCapture(
    jsi::Runtime& rt,
    std::optional<std::shared_ptr<const ShadowNode>> shadowNode,
    double pointerId) {
  auto backend = getBackend(rt);
  return backend != nullptr &&
      backend->hasPointerCapture(
          static_cast<int>(pointerId), getFamily(shadowNode));
}

double NativePointerEvents::setPointerCapture(
    jsi::Runtime& rt,
    std::optional<std::shared_ptr<const ShadowNode>> shadowNode,
    double pointerId) {
  auto backend = getBackend(rt);
  return backend == nullptr
      ? 0
      : static_cast<double>(backend->setPointerCapture(
            static_cast<int>(pointerId), getFamily(shadowNode)));
}

double NativePointerEvents::releasePointerCapture(
    jsi::Runtime& rt,
    std::optional<std::shared_ptr<const ShadowNode>> shadowNode,
    double pointerId) {
  auto backend = getBackend(rt);
  return backend == nullptr
      ? 0
      : static_cast<double>(backend->releasePointerCapture(
            static_cast<int>(pointerId), getFamily(shadowNode)));
}

double NativePointerEvents::getMaxTouchPoints(jsi::Runtime& rt) {
  auto backend = getBackend(rt);
  return backend != nullptr ? backend->getMaxTouchPoints() : 0;
}

} // namespace facebook::react
