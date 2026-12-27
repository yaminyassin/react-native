/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.uimanager

import android.app.Activity
import android.content.Context
import android.os.Build
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.contentcapture.NodeRequester
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import com.facebook.react.R
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.common.mapbuffer.WritableMapBuffer
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.uimanager.ReactAccessibilityDelegate.AccessibilityRole
import com.facebook.react.util.AndroidVersion
import com.facebook.react.views.text.PreparedLayout
import com.facebook.react.views.text.PreparedLayoutTextView
import com.facebook.react.views.text.ReactTextViewAccessibilityDelegate
import com.facebook.react.views.text.TextAttributeProps
import com.facebook.react.views.text.internal.span.ReactClickableSpan
import com.facebook.react.views.view.ReactViewGroup
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.util.ReflectionHelpers

@OptIn(UnstableReactNativeAPI::class)
@RunWith(RobolectricTestRunner::class)
class ContentCaptureNodesTest {
  private lateinit var root: ReactViewGroup
  private val sdkInt = Build.VERSION.SDK_INT

  @Before
  fun setUp() {
    ReactNativeFeatureFlagsForTests.setUp()
    val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    val window = FrameLayout(activity)
    root = ReactViewGroup(activity)
    window.addView(root)
    activity.setContentView(window)
    // In a small window, most nodes are complete
    for (parent in listOf(window, root)) {
      repeat(30) { parent.addView(View(activity)) }
    }

    // AndroidX looks up constants of the current Android version when its classes are loaded. The
    // SDK of the tests doesn't have those of Android 17, so load the classes first.
    button()
    setSdkInt(AndroidVersion.VERSION_CODE_CINNAMON_BUN)
  }

  @After
  fun tearDown() {
    setSdkInt(sdkInt)
  }

  @Test
  fun `content capture does not build the nodes of children`() {
    val label = NodeCountingTextView(root.context)

    assertThat(NodeRequester.requestNode(show(button(label = label))).text).isNull()

    assertThat(label.nodeCount).isEqualTo(0)
  }

  @Test
  fun `content capture gets nothing but the text of a node`() {
    val viewNode = NodeRequester.requestNode(show(ReactViewGroup(root.context)))
    val textNode = NodeRequester.requestNode(show(text(SpannableString("Hello"))))

    assertThat(viewNode.text).isNull()
    assertThat(viewNode.className).isNull()
    assertThat(textNode.text.toString()).isEqualTo("Hello")
    assertThat(textNode.className).isNull()
  }

  @Test
  fun `in a small window, content capture only gets short nodes of views that children describe`() {
    root.removeAllViews()
    val container = ReactViewGroup(root.context)
    container.setTag(R.id.react_test_id, "container")
    container.addView(button())
    ReactAccessibilityDelegate.setDelegate(container, false, 0)
    val header = text(SpannableString("Hello"))
    header.setTag(R.id.accessibility_role, AccessibilityRole.HEADER)

    assertThat(NodeRequester.requestNode(show(button())).className).isNull()
    assertThat(NodeRequester.requestNode(show(container)).className).isNotNull()
    assertThat(NodeRequester.requestNode(show(header)).className).isNotNull()
  }

  @Test
  fun `content capture gets the text that a subclass adds`() {
    val views =
        listOf(
            object : ReactViewGroup(root.context) {
              override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(info)
                info.text = info.className
              }
            },
            object : ReactViewGroup(root.context) {
              override fun createAccessibilityNodeInfo(): AccessibilityNodeInfo =
                  super.createAccessibilityNodeInfo().also { it.text = it.className }
            },
        )

    for (view in views) {
      assertThat(NodeRequester.requestNode(show(button(view))).text)
          .isEqualTo("android.widget.Button")
    }
  }

  @Test
  fun `content capture gets the text that another delegate adds`() {
    val delegate =
        object : AccessibilityDelegateCompat() {
          override fun onInitializeAccessibilityNodeInfo(
              host: View,
              info: AccessibilityNodeInfoCompat,
          ) {
            super.onInitializeAccessibilityNodeInfo(host, info)
            info.text = info.className
          }
        }

    for (view in listOf(button(), text(SpannableString("Hello")))) {
      ViewCompat.setAccessibilityDelegate(view, delegate)

      assertThat(NodeRequester.requestNode(show(view)).text).isEqualTo("android.view.ViewGroup")
    }
  }

  @Test
  fun `content capture gets the complete node of a view with virtual children`() {
    val text = SpannableString("Hello world")
    text.setSpan(ReactClickableSpan(1), 6, 11, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)

    val node = NodeRequester.requestNode(show(text(text)))

    assertThat(node.text.toString()).isEqualTo("Hello world")
    assertThat(node.className).isEqualTo("android.view.ViewGroup")
    assertThat(node.childCount).isEqualTo(1)
  }

  @Test
  fun `content capture disables the focus of views that an accessibility order leaves out`() {
    val child = ReactViewGroup(root.context)
    val container = ReactViewGroup(root.context)
    val view = ReactViewGroup(root.context)
    for (focusable in listOf(child, container)) {
      focusable.isFocusable = true
    }
    container.setTag(R.id.view_tag_native_id, "container")
    container.addView(child)
    view.axOrderList = mutableListOf("container")
    view.addView(container)
    show(view)

    NodeRequester.requestNode(view)
    NodeRequester.requestNode(container)

    assertThat(container.isFocusable).isTrue()
    assertThat(child.isFocusable).isFalse()
  }

  @Test
  fun `views get complete nodes of their children while content capture asks for their own`() {
    val button = button()
    var node: AccessibilityNodeInfo? = null
    val parent =
        object : FrameLayout(root.context) {
          override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
            super.onInitializeAccessibilityNodeInfo(info)
            node = button.createAccessibilityNodeInfo()
          }
        }
    parent.addView(button)

    NodeRequester.requestNode(show(parent))

    assertIsCompleteButton(node)
  }

  @Test
  fun `views are described by their children while content capture asks for their nodes`() {
    val view =
        object : ReactViewGroup(root.context) {
          override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
            super.onInitializeAccessibilityNodeInfo(info)
          }
        }

    assertIsCompleteButton(NodeRequester.requestNode(show(button(view, label = button()))))
  }

  @Test
  fun `nodes without a source are complete`() {
    val node = AccessibilityNodeInfo()

    NodeRequester.fillNode(show(button()), node)

    assertIsCompleteButton(node)
  }

  @Test
  fun `the app gets complete nodes`() {
    val button = show(button())
    val text = show(text(SpannableString("Hello")))

    repeat(2) {
      assertIsCompleteButton(button.createAccessibilityNodeInfo())
      assertThat(text.createAccessibilityNodeInfo().className).isEqualTo("android.view.ViewGroup")
      NodeRequester.requestNode(button)
      NodeRequester.requestNode(text)
    }
  }

  @Test
  fun `nodes are complete when an accessibility service is enabled`() {
    val context = root.context
    val manager = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
    shadowOf(manager).setEnabled(true)

    assertIsCompleteButton(NodeRequester.requestNode(show(button())))
  }

  @Test
  fun `nodes are complete before Android 17`() {
    setSdkInt(AndroidVersion.VERSION_CODE_BAKLAVA)

    assertIsCompleteButton(NodeRequester.requestNode(show(button())))
  }

  private fun setSdkInt(sdk: Int) {
    ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", sdk)
  }

  private fun assertIsCompleteButton(node: AccessibilityNodeInfo?) {
    assertThat(node?.className).isEqualTo("android.widget.Button")
    assertThat(node?.contentDescription).isEqualTo("Save")
  }

  private fun <T : View> show(view: T): T {
    root.addView(view)
    return view
  }

  private fun button(
      view: ReactViewGroup = ReactViewGroup(root.context),
      label: View = NodeCountingTextView(root.context),
  ): ReactViewGroup {
    view.id = 1
    view.setTag(R.id.accessibility_role, AccessibilityRole.BUTTON)
    view.addView(label)
    ReactAccessibilityDelegate.setDelegate(view, view.isFocusable, view.importantForAccessibility)
    return view
  }

  private fun text(text: Spanned): PreparedLayoutTextView {
    val view = PreparedLayoutTextView(root.context)
    view.id = 2
    view.preparedLayout =
        PreparedLayout(
            StaticLayout.Builder.obtain(text, 0, text.length, TextPaint(), 1000).build(),
            /* maximumNumberOfLines = */ Int.MAX_VALUE,
            /* verticalOffset = */ 0f,
            /* reactTags = */ intArrayOf(2),
            /* textBreakStrategy = */ Layout.BREAK_STRATEGY_SIMPLE,
            /* justificationMode = */ 0,
            baseTextAttributes = TextAttributeProps.fromMapBuffer(WritableMapBuffer()),
            /* sourceText = */ text,
        )
    ReactTextViewAccessibilityDelegate.updateAccessibilityLinks(view, text)
    return view
  }

  private class NodeCountingTextView(context: Context) : TextView(context) {
    var nodeCount = 0

    init {
      text = "Save"
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
      nodeCount++
      super.onInitializeAccessibilityNodeInfo(info)
    }
  }
}
