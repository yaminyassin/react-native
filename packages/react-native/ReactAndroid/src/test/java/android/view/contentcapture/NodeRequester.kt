/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package android.view.contentcapture

import android.view.View
import android.view.accessibility.AccessibilityNodeInfo

/** Asks for nodes from the package of content capture, as its MainContentCaptureSession does. */
object NodeRequester {
  fun requestNode(view: View): AccessibilityNodeInfo = view.createAccessibilityNodeInfo()

  fun fillNode(view: View, node: AccessibilityNodeInfo): Unit =
      view.onInitializeAccessibilityNodeInfo(node)
}
