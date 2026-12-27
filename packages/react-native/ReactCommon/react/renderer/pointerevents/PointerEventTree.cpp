/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "PointerEventTree.h"

#include <react/renderer/components/view/ViewProps.h>
#include <react/renderer/core/LayoutableShadowNode.h>
#include <react/renderer/mounting/ShadowTree.h>
#include <react/renderer/uimanager/UIManager.h>

#include <algorithm>
#include <array>

namespace facebook::react {

namespace {

using Trait = ShadowNodeTraits::Trait;

/*
 * The way to a node in the tree that was committed last.
 */
struct NodePath {
  /* Keeps the nodes alive. Null when the surface is gone. */
  RootShadowNode::Shared root;

  /* The nodes around it, the root first. */
  ShadowNodeFamily::AncestorList ancestors;
};

const ShadowNode& getChild(const auto& ancestor) {
  const auto& [parent, childIndex] = ancestor;
  return *parent.get().getChildren()[childIndex];
}

NodePath getNodePath(
    const UIManager& uiManager,
    const ShadowNodeFamily& family) {
  auto path = NodePath{};
  uiManager.getShadowTreeRegistry().visit(
      family.getSurfaceId(), [&](const ShadowTree& shadowTree) {
        path.root = shadowTree.getCurrentRevision().rootShadowNode;
      });
  if (path.root != nullptr) {
    path.ancestors = family.getAncestors(*path.root);
  }
  return path;
}

/*
 * Converts points of a surface to the coordinate systems of the nodes on a
 * path. Calls `visit` for each one except the root, with the points relative to
 * its border box.
 */
template <size_t N>
void forEachNodeOnPath(
    const UIManager& uiManager,
    const NodePath& path,
    const std::array<Point, N>& clientPoints,
    const auto& visit) {
  auto points = clientPoints;
  const LayoutableShadowNode* parent = path.root.get();
  const auto* transformOverrides = uiManager.getTransformOverrideProvider();
  for (const auto& ancestor : path.ancestors) {
    const auto& child = getChild(ancestor);
    if (!child.getTraits().check(Trait::ViewKind)) {
      // A text in a text.
      break;
    }
    const auto& node = static_cast<const LayoutableShadowNode&>(child);
    if (node.getTraits().check(Trait::RootNodeKind)) {
      // A modal has a window of its own, and these are points in it.
      points = clientPoints;
    } else {
      auto contentOrigin =
          parent->getContentOriginOffset(/* includeTransform */ false);
      auto transformOverride = transformOverrides != nullptr
          ? transformOverrides->getTransformOverride(node)
          : std::nullopt;
      auto transform = transformOverride.value_or(node.getTransform());
      auto frame = node.getLayoutMetrics().frame;
      auto center = frame.getCenter();
      for (auto& point : points) {
        point -= contentOrigin;
        if (transform != Transform::Identity()) {
          point = applyInverseTransform(point - center, transform) + center;
        }
        point -= frame.origin;
      }
    }
    visit(node, points);
    parent = &node;
  }
}

/*
 * Whether a node is a view without a native one. It has no transform and does
 * not scroll.
 */
bool isFlattened(const std::shared_ptr<const ShadowNode>& node) {
  auto traits = node->getTraits();
  return traits.check(Trait::ViewKind) && !traits.check(Trait::FormsView);
}

/*
 * Whether a point is in a rectangle. The right and the bottom edge are not a
 * part of it, like on every platform. Leaves only a part of `area` around the
 * point where the answer is the same.
 */
bool isInside(const Rect& rect, Point point, PointerArea& area) {
  auto start = rect.origin;
  auto end = start + Point{.x = rect.size.width, .y = rect.size.height};
  if (point.x < start.x) {
    area.end.x = std::min(area.end.x, start.x);
  } else if (point.x >= end.x) {
    area.start.x = std::max(area.start.x, end.x);
  } else if (point.y < start.y) {
    area.end.y = std::min(area.end.y, start.y);
  } else if (point.y >= end.y) {
    area.start.y = std::max(area.start.y, end.y);
  } else {
    area.start = {
        .x = std::max(area.start.x, start.x),
        .y = std::max(area.start.y, start.y)};
    area.end = {
        .x = std::min(area.end.x, end.x), .y = std::min(area.end.y, end.y)};
    return true;
  }
  return false;
}

/*
 * The deepest flattened descendant under a point. `origin` is where the content
 * of `parent` begins.
 */
std::shared_ptr<const ShadowNodeFamily> findFlattenedNode(
    const ShadowNode& parent,
    Point origin,
    Point point,
    PointerArea& area) {
  const auto& children = parent.getChildren();
  // The last child is on top.
  for (auto child = children.rbegin(); child != children.rend(); child++) {
    if (!isFlattened(*child)) {
      continue;
    }
    const auto& node = static_cast<const LayoutableShadowNode&>(**child);
    auto layoutMetrics = node.getLayoutMetrics();
    layoutMetrics.frame.origin += origin;
    if (!isInside(layoutMetrics.getOverflowInsetFrame(), point, area)) {
      continue;
    }
    if (auto result =
            findFlattenedNode(node, layoutMetrics.frame.origin, point, area)) {
      return result;
    }
    if (node.canBeTouchTarget() && isInside(layoutMetrics.frame, point, area)) {
      return node.getFamilyShared();
    }
  }
  return nullptr;
}

} // namespace

Point applyInverseTransform(Point point, const Transform& transform) {
  const auto& matrix = transform.matrix;
  double a = matrix[0], b = matrix[1], c = matrix[3];
  double d = matrix[4], e = matrix[5], f = matrix[7];
  double g = matrix[12], h = matrix[13], i = matrix[15];
  double x = point.x, y = point.y;

  auto resultX = x * (e * i - f * h) + y * (f * g - d * i) + (d * h - e * g);
  auto resultY = x * (c * h - b * i) + y * (a * i - c * g) + (b * g - a * h);
  auto resultW = x * (b * f - c * e) + y * (c * d - a * f) + (a * e - b * d);
  if (resultW == 0) {
    return point;
  }
  return {
      .x = static_cast<Float>(resultX / resultW),
      .y = static_cast<Float>(resultY / resultW)};
}

Point getOffsetPoint(
    const UIManager& uiManager,
    const ShadowNodeFamily& node,
    Point clientPoint) {
  auto result = clientPoint;
  forEachNodeOnPath(
      uiManager,
      getNodePath(uiManager, node),
      std::array{clientPoint},
      [&](const LayoutableShadowNode& node, const auto& points) {
        auto borderWidth = node.getLayoutMetrics().borderWidth;
        result = points[0] - Point{.x = borderWidth.left, .y = borderWidth.top};
      });
  return result;
}

DeepestNode findDeepestNode(
    const UIManager& uiManager,
    const std::shared_ptr<const ShadowNodeFamily>& platformNode,
    Point point) {
  auto result = DeepestNode{.node = platformNode};
  auto path = getNodePath(uiManager, *platformNode);
  if (path.root == nullptr) {
    return result;
  }
  const auto& node =
      path.ancestors.empty() ? *path.root : getChild(path.ancestors.back());
  if (&node.getFamily() != platformNode.get() ||
      !node.getTraits().check(Trait::ViewKind)) {
    // It was removed, or is a text in a text.
    return result;
  }
  const auto& view = static_cast<const LayoutableShadowNode&>(node);
  if (view.canChildrenBeTouchTarget()) {
    auto origin = view.getContentOriginOffset(/* includeTransform */ false);
    if (auto flattenedNode =
            findFlattenedNode(view, origin, point, result.area)) {
      result.node = std::move(flattenedNode);
    }
  }
  return result;
}

std::vector<PressedNode> getPressedNodes(
    const UIManager& uiManager,
    const ShadowNodeFamily& node,
    Point clientPoint) {
  auto nodes = std::vector<PressedNode>{};
  forEachNodeOnPath(
      uiManager,
      getNodePath(uiManager, node),
      std::array{
          clientPoint,
          clientPoint + Point{.x = 1, .y = 0},
          clientPoint + Point{.x = 0, .y = 1}},
      [&](const LayoutableShadowNode& node, const auto& points) {
        nodes.push_back(
            {.tag = node.getTag(),
             .touchAction =
                 static_cast<const ViewProps&>(*node.getProps()).touchAction,
             .right = points[1] - points[0],
             .down = points[2] - points[0]});
      });
  std::ranges::reverse(nodes);
  return nodes;
}

} // namespace facebook::react
