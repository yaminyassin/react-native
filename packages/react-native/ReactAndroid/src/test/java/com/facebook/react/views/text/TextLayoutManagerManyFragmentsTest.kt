/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:OptIn(UnstableReactNativeAPI::class)

package com.facebook.react.views.text

import android.graphics.Color
import android.text.Layout
import android.text.Spannable
import android.text.SpannableString
import android.text.Spanned
import android.text.style.MetricAffectingSpan
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.common.mapbuffer.MapBuffer
import com.facebook.react.common.mapbuffer.ReadableMapBuffer
import com.facebook.react.common.mapbuffer.WritableMapBuffer
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlagsForTests
import com.facebook.react.uimanager.DisplayMetricsHolder
import com.facebook.react.uimanager.ReactAccessibilityDelegate.Role
import com.facebook.react.views.text.internal.span.CustomLineHeightSpan
import com.facebook.react.views.text.internal.span.CustomStyleSpan
import com.facebook.react.views.text.internal.span.ReactAbsoluteSizeSpan
import com.facebook.react.views.text.internal.span.ReactForegroundColorSpan
import com.facebook.react.views.text.internal.span.ReactFragmentIndexSpan
import com.facebook.react.views.text.internal.span.ReactLinkSpan
import com.facebook.react.views.text.internal.span.TextInlineViewPlaceholderSpan
import com.facebook.testutils.shadows.ShadowNativeLoader
import com.facebook.yoga.YogaMeasureMode
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.AdditionalAnswers.delegatesTo
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.mock
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The spans and the layout of a text with many nested Texts, like a highlighted code block. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowNativeLoader::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLayoutManagerManyFragmentsTest {

  @Before
  fun setUp() {
    ReactNativeFeatureFlagsForTests.setUp()
    DisplayMetricsHolder.initDisplayMetricsIfNotInitialized(RuntimeEnvironment.getApplication())
  }

  @After
  fun tearDown() {
    DisplayMetricsHolder.setScreenDisplayMetrics(null)
  }

  @Test
  fun `each fragment has its spans in the order they were added`() {
    val text = prepare(FRAGMENTS).sourceText as Spanned

    var start = 0
    val expected =
        FRAGMENTS.flatMapIndexed { i, fragment ->
          val end = start + fragment.text.length
          val flags =
              if (start == 0) Spanned.SPAN_INCLUSIVE_INCLUSIVE else Spanned.SPAN_EXCLUSIVE_INCLUSIVE
          val types =
              if (fragment.isInlineView) {
                listOf(TextInlineViewPlaceholderSpan::class.java)
              } else {
                listOfNotNull(
                    if (fragment.isLink) ReactLinkSpan::class.java else null,
                    ReactForegroundColorSpan::class.java,
                    ReactAbsoluteSizeSpan::class.java,
                    if (fragment.isBold) CustomStyleSpan::class.java else null,
                    CustomLineHeightSpan::class.java,
                    ReactFragmentIndexSpan::class.java,
                )
              }
          types.map { "${it.simpleName} $start-$end $flags" }.also { start = end }
        }
    assertThat(describeSpans(text)).containsExactlyElementsOf(expected)
    assertThat(
            text.getSpans(0, text.length, ReactFragmentIndexSpan::class.java).map {
              it.fragmentIndex
            },
        )
        .containsExactlyElementsOf(FRAGMENTS.indices.filterNot { FRAGMENTS[it].isInlineView })
  }

  @Test
  fun `the layout is that of a plain SpannableString with the same spans`() {
    for (widthMode in listOf(YogaMeasureMode.EXACTLY, YogaMeasureMode.AT_MOST)) {
      val prepared = prepare(FRAGMENTS, widthMode)
      val text = prepared.sourceText as Spannable
      val plain =
          TextLayoutManager.createLayout(
                  SpannableString(text),
                  prepared.layout.paint,
                  attributedString(FRAGMENTS),
                  paragraphAttributes(),
                  WIDTH,
                  widthMode,
                  Float.NaN,
                  YogaMeasureMode.UNDEFINED,
              )
              .layout

      assertThat(prepared.layout.lineCount).isGreaterThan(5)
      assertThat(describeLines(prepared.layout)).isEqualTo(describeLines(plain))
    }
  }

  @Test
  fun `only text with many fragments has an index of its spans`() {
    val text = prepare(FRAGMENTS).sourceText

    assertThat((text as IndexedSpannableString).isIndexed).isTrue()
    assertThat(prepare(FRAGMENTS.take(5)).sourceText)
        .isExactlyInstanceOf(SpannableString::class.java)
  }

  @Test
  fun `the callback can add, move and remove spans`() {
    val added = ReactForegroundColorSpan(Color.GREEN)
    var moved: Any? = null
    var removed: Any? = null
    val text =
        prepare(FRAGMENTS) { spannable ->
              val sizes = spannable.getSpans(0, spannable.length, MetricAffectingSpan::class.java)
              moved = sizes[3]
              removed = sizes[5]
              spannable.setSpan(added, 1, 3, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
              spannable.setSpan(sizes[3], 20, 30, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
              spannable.removeSpan(sizes[5])
            }
            .sourceText as Spanned

    assertThat(text.getSpans(1, 3, ReactForegroundColorSpan::class.java)).contains(added)
    assertThat(text.getSpanStart(added)).isEqualTo(1)
    assertThat(text.getSpanEnd(added)).isEqualTo(3)
    assertThat(text.getSpanStart(moved)).isEqualTo(20)
    assertThat(text.getSpanEnd(moved)).isEqualTo(30)
    assertThat(text.getSpans(0, 20, Any::class.java)).doesNotContain(moved)
    assertThat(text.getSpans(20, 30, Any::class.java)).contains(moved)
    assertThat(text.getSpanStart(removed)).isEqualTo(-1)
    assertThat(text.getSpans(0, text.length, Any::class.java)).doesNotContain(removed)
    assertThat(describeSpans(text)).isEqualTo(describeSpans(SpannableString(text)))
  }

  private class Fragment(
      val text: String,
      val isBold: Boolean = false,
      val isLink: Boolean = false,
      val isInlineView: Boolean = false,
  )

  private fun prepare(
      fragments: List<Fragment>,
      widthMode: YogaMeasureMode = YogaMeasureMode.EXACTLY,
      callback: ReactTextViewManagerCallback? = null,
  ): PreparedLayout =
      TextLayoutManager.createPreparedLayout(
          RuntimeEnvironment.getApplication().assets,
          readable(attributedString(fragments)),
          readable(paragraphAttributes()),
          WIDTH,
          widthMode,
          Float.NaN,
          YogaMeasureMode.UNDEFINED,
          callback,
      )

  private fun attributedString(fragments: List<Fragment>): WritableMapBuffer {
    val fragmentMap = WritableMapBuffer()
    fragments.forEachIndexed { i, fragment ->
      val buffer =
          WritableMapBuffer()
              .put(TextLayoutManager.FR_KEY_STRING, fragment.text)
              .put(TextLayoutManager.FR_KEY_REACT_TAG, i + 1)
              .put(
                  TextLayoutManager.FR_KEY_TEXT_ATTRIBUTES,
                  attributes(if (i % 2 == 0) Color.BLACK else Color.RED, fragment),
              )
      if (fragment.isInlineView) {
        buffer
            .put(TextLayoutManager.FR_KEY_IS_ATTACHMENT, true)
            .put(TextLayoutManager.FR_KEY_WIDTH, 10.0)
            .put(TextLayoutManager.FR_KEY_HEIGHT, 10.0)
      }
      fragmentMap.put(i, buffer)
    }
    return WritableMapBuffer()
        .put(TextLayoutManager.AS_KEY_FRAGMENTS, fragmentMap)
        .put(TextLayoutManager.AS_KEY_BASE_ATTRIBUTES, attributes(Color.BLACK, Fragment("")))
  }

  private fun attributes(color: Int, fragment: Fragment): WritableMapBuffer =
      WritableMapBuffer().apply {
        put(TextAttributeProps.TA_KEY_FOREGROUND_COLOR, color)
        put(TextAttributeProps.TA_KEY_FONT_SIZE, 14.0)
        put(TextAttributeProps.TA_KEY_LINE_HEIGHT, 20.0)
        if (fragment.isBold) put(TextAttributeProps.TA_KEY_FONT_WEIGHT, "bold")
        if (fragment.isLink) put(TextAttributeProps.TA_KEY_ROLE, Role.LINK.ordinal)
      }

  private fun paragraphAttributes(): WritableMapBuffer =
      WritableMapBuffer()
          .put(TextLayoutManager.PA_KEY_TEXT_BREAK_STRATEGY, "highQuality")
          .put(TextLayoutManager.PA_KEY_HYPHENATION_FREQUENCY, "none")

  private fun readable(buffer: MapBuffer): ReadableMapBuffer {
    val result = mock(ReadableMapBuffer::class.java, delegatesTo<Any>(buffer))
    for (entry in buffer) {
      if (entry.type == MapBuffer.DataType.MAP) {
        doReturn(readable(entry.mapBufferValue)).`when`(result).getMapBuffer(entry.key)
      }
    }
    return result
  }

  private fun describeSpans(text: Spanned): List<String> =
      text.getSpans(0, text.length, Any::class.java).map {
        "${it.javaClass.simpleName} ${text.getSpanStart(it)}-${text.getSpanEnd(it)} " +
            "${text.getSpanFlags(it)}"
      }

  private fun describeLines(layout: Layout): List<String> =
      (0 until layout.lineCount).map {
        "${layout.getLineEnd(it)} ${layout.getLineTop(it)} ${layout.getLineBaseline(it)} " +
            "${layout.getLineLeft(it)} ${layout.getLineWidth(it)}"
      }

  private companion object {
    const val WIDTH = 300f

    // Bold and regular words over several lines and paragraphs, with links, inline views, line
    // breaks in the middle and at the end of a fragment, and empty fragments at both ends and next
    // to each other.
    val FRAGMENTS =
        listOf(Fragment("")) +
            (0 until 60).map { i ->
              when {
                i % 20 == 7 -> Fragment("\uFFFC", isInlineView = true)
                i % 20 == 11 || i % 20 == 12 -> Fragment("")
                i % 15 == 4 -> Fragment("link $i ", isLink = true)
                i % 15 == 9 -> Fragment("end $i\n", isBold = true)
                i % 15 == 13 -> Fragment("one $i\ntwo ")
                else -> Fragment("word$i ", isBold = i % 2 == 1)
              }
            } +
            listOf(Fragment(""))
  }
}
