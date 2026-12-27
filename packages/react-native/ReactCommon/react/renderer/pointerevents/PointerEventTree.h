/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/PrivateGuard.h>

#include <react/renderer/components/view/primitives.h>
#include <react/renderer/core/ShadowNodeFamily.h>
#include <react/renderer/graphics/Float.h>
#include <react/renderer/graphics/Point.h>
#include <react/renderer/graphics/Transform.h>

#include <limits>
#include <memory>
#include <vector>

namespace facebook::react {

class UIManager;

/*
 * What the backend reads from the tree that was committed last.
 */

/*
 * Applies the inverse of a transform to a point on the plane of a view. Returns
 * the point itself when the view has no area on the screen.
 *
 * `Transform` multiplies the row vector `[x y z w]` from the left. On the plane
 * of the view z is 0, and the z of the result is not used, so a 3x3 matrix is
 * enough, also with a perspective. The inverse is computed up to a factor,
 * which the division by the last component removes.
 */
Point applyInverseTransform(Point point, const Transform &transform);

/*
 * Converts a point of a surface to the coordinate system of a node, relative to
 * its padding edge.
 */
Point getOffsetPoint(const UIManager &uiManager, const ShadowNodeFamily &node, Point clientPoint);

/*
 * An area without its border, in the coordinate system of a node.
 */
struct PointerArea {
  Point start{.x = -std::numeric_limits<Float>::infinity(), .y = -std::numeric_limits<Float>::infinity()};
  Point end{.x = std::numeric_limits<Float>::infinity(), .y = std::numeric_limits<Float>::infinity()};
};

struct DeepestNode {
  std::shared_ptr<const ShadowNodeFamily> node;

  /* Where in the node of the platform this is the deepest one. */
  PointerArea area;
};

/*
 * The deepest node under a point. A platform knows only nodes that have a native
 * view. A view that draws nothing has none: it is flattened into the one around
 * it, which is what the platform finds.
 *
 * `point` is relative to the border box of the node that the platform found.
 */
DeepestNode
findDeepestNode(const UIManager &uiManager, const std::shared_ptr<const ShadowNodeFamily> &platformNode, Point point);

/*
 * What decides whether a view can scroll or zoom with a pointer.
 */
struct PressedNode {
  Tag tag;
  TouchAction touchAction;

  /*
   * How far a step to the right on the screen, and a step down, go in the
   * coordinate system of the node. A transform can turn it.
   */
  Point right;
  Point down;
};

/*
 * A node that was pressed at a point, and the nodes around it, the root last.
 */
std::vector<PressedNode> getPressedNodes(const UIManager &uiManager, const ShadowNodeFamily &node, Point clientPoint);

} // namespace facebook::react
