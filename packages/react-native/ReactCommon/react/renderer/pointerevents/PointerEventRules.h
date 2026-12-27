/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/PrivateGuard.h>

#include <React/RendererCore.h>
#include <React/View.h>

#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "PointerSample.h"

namespace facebook::react {

/*
 * A node and its ancestors, the root last. Empty for no node. The ancestors are
 * kept because a node that was removed forgets its parent.
 */
using PointerPath = std::shared_ptr<const std::vector<PointerTarget>>;

PointerPath getPointerPath(PointerTarget target);

enum class PointerEventType : uint8_t {
  Over,
  Enter,
  Down,
  RawUpdate,
  Move,
  Up,
  Cancel,
  Out,
  Leave,
  GotCapture,
  LostCapture,
  Click,
  AuxClick,
  ContextMenu,
};

struct PointerEventDescription {
  /* What listeners and React know the event by. */
  std::string name;

  /* The bits of `ViewEvents` for the listeners of both phases, and of one. */
  uint64_t listeners;
  uint64_t captureListeners;

  /* The priority that React DOM gives to the updates of a handler. */
  ReactEventPriority priority;
  bool bubbles;
};

/* In the order of `PointerEventType`. */
const std::array<PointerEventDescription, 14> &getPointerEventDescriptions();

const PointerEventDescription &getPointerEventDescription(PointerEventType type);

/*
 * What the next events of a pointer depend on, besides its samples. Handlers
 * change `pendingCapture`, and so they change what follows.
 */
struct PointerState {
  /* The bits of `PointerEvent.buttons`. */
  int buttons{0};

  /* Where each button was pressed. The index is `PointerEvent.button`. */
  std::array<PointerTarget, 6> pressed;

  /* The node that got the last `pointerover`. */
  PointerPath path;

  /*
   * The "pointer capture target override" of the specification, and the pending
   * one.
   */
  PointerTarget capture;
  PointerTarget pendingCapture;

  /* Whether there is no more input from the pointer. */
  bool isCancelled{false};

  PointerTarget getTarget() const
  {
    return path == nullptr ? nullptr : path->front();
  }
};

/*
 * A part of a sample. A sample has more than one when a handler of one event can
 * change the events after it in the same sample.
 */
struct PointerStep {
  enum class Kind : uint8_t {
    /*
     * The pointer enters and captures what the sample says. Comes before every
     * event that must not be lost: when a handler removes the target in between,
     * that event goes to the nearest ancestor that is left.
     */
    Arrive,
    /* A button changed, or there is no more input. */
    Act,
    /* The click of a button that was released while another one is pressed. */
    Click,
    /* What follows when no button is pressed any more. */
    End,
    /* Has the arrival in it. */
    Move,
  };

  Kind kind;

  /*
   * The event of `Act`. It is a move when another button stays pressed.
   * https://www.w3.org/TR/pointerevents3/#chorded-button-interactions
   */
  PointerEventType type{PointerEventType::Move};

  /* The button that changed, -1 when none did. */
  int button{-1};

  /* The buttons that are pressed after this step. */
  int buttons{0};

  /* `PointerEvent.detail` of a click with this step. 0 when there is none. */
  int clickCount{0};

  /* Whether a `pointerrawupdate` follows the arrival. */
  bool hasRawUpdate{false};

  std::shared_ptr<const PointerSample> sample;

  /*
   * The samples of the moves that this one took the place of, the oldest first.
   * https://www.w3.org/TR/pointerevents3/#coalesced-events
   */
  std::vector<std::shared_ptr<const PointerSample>> olderSamples;

  /*
   * What was under the pointer when the sample arrived, if it says so.
   */
  PointerPath hitPath;
};

struct DerivedPointerEvent {
  PointerEventType type;
  PointerTarget target;
  PointerTarget relatedTarget;

  /* Whether the event is for the document of the root `target`. */
  bool isForDocument{false};
};

/*
 * The rules of the specification: which events a step has, in which order, and
 * for which nodes. Changes the state to the one after the step.
 *
 * Reads the tree that was committed last. Nothing else changes the result.
 */
std::vector<DerivedPointerEvent> derivePointerEvents(PointerState &state, const PointerStep &step);

/*
 * Whether a node is in the tree that was committed last.
 */
bool isPointerTargetConnected(const PointerTarget &target);

} // namespace facebook::react
