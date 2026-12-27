/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.uimanager

import android.content.Context
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.annotation.RequiresApi
import com.facebook.react.R
import com.facebook.react.uimanager.ReactAccessibilityDelegate.AccessibilityRole
import com.facebook.react.util.AndroidVersion

/**
 * Recognizes accessibility nodes that are built only for content capture.
 *
 * Android 17 asks each view that appears for its accessibility node, even when no accessibility
 * service is enabled, and reads nothing but the text of the node. A complete node is expensive on a
 * large screen: Android searches the window for a label of the view, and
 * [ReactAccessibilityDelegate] describes the view by walking its children.
 */
internal object ContentCaptureNodes {
  private const val LARGE_WINDOW_VIEW_COUNT = 100

  /**
   * To be called from [View.onInitializeAccessibilityNodeInfo]. Returns whether content capture
   * asked for this node of [view], so that nothing but its text will be read, and whether leaving
   * out the rest saves time. Everyone else needs a complete node.
   */
  fun isTextRequest(view: View, info: AccessibilityNodeInfo): Boolean =
      Build.VERSION.SDK_INT >= AndroidVersion.VERSION_CODE_CINNAMON_BUN &&
          !isAccessibilityEnabled(view.context) &&
          isExpensive(view) &&
          isSource(view, info) &&
          isCalledByContentCapture()

  private fun isAccessibilityEnabled(context: Context): Boolean =
      (context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager)
          ?.isEnabled != false

  /**
   * Whether a complete node costs more than reading the stack. That's the case if
   * [ReactAccessibilityDelegate] describes the view by its children, or if Android has to search a
   * large window for its label. The numbers of children on the way up to the content of the window
   * give an idea of its size.
   */
  private fun isExpensive(view: View): Boolean {
    if (
        view is ViewGroup &&
            view.childCount > 0 &&
            (AccessibilityRole.fromViewTag(view) != null ||
                view.getTag(R.id.accessibility_state) != null ||
                view.getTag(R.id.accessibility_actions) != null)
    ) {
      return true
    }
    var viewCount = 1
    var parent = view.parent
    while (
        parent is ViewGroup &&
            parent.id != android.R.id.content &&
            viewCount < LARGE_WINDOW_VIEW_COUNT
    ) {
      viewCount *= parent.childCount
      parent = parent.parent
    }
    return viewCount >= LARGE_WINDOW_VIEW_COUNT
  }

  /**
   * Whether this is the node of the view itself, like all nodes of
   * [View.createAccessibilityNodeInfo]. Nodes that only help to describe a parent have no source,
   * and reading the stack for each of them would be slow.
   */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun isSource(view: View, info: AccessibilityNodeInfo): Boolean =
      AccessibilityNodeInfo(view) == info // compares nothing but the source and the window

  /**
   * Whether content capture itself called [View.createAccessibilityNodeInfo] for the current node.
   * Nothing else may be in between: a subclass could add a text, and a parent or a node provider
   * needs a complete node.
   */
  private fun isCalledByContentCapture(): Boolean {
    var isCaller = false
    // This mostly runs in code that isn't compiled yet, where a StackWalker is slower.
    for (frame in Throwable().stackTrace) {
      if (!isCaller) {
        isCaller = frame.methodName == "onInitializeAccessibilityNodeInfo"
      } else if (
          !frame.className.startsWith("android.view.View") ||
              "createAccessibilityNodeInfo" !in frame.methodName
      ) {
        return frame.className.startsWith("android.view.contentcapture.")
      }
    }
    return false
  }
}
