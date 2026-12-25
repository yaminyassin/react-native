/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.text

import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableString
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.SpannedString
import android.text.style.CharacterStyle
import android.text.style.ClickableSpan
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.text.style.ParagraphStyle
import android.text.style.ReplacementSpan
import com.facebook.react.views.text.internal.span.CustomLetterSpacingSpan
import com.facebook.react.views.text.internal.span.CustomLineHeightSpan
import com.facebook.react.views.text.internal.span.ReactAbsoluteSizeSpan
import com.facebook.react.views.text.internal.span.ReactForegroundColorSpan
import com.facebook.react.views.text.internal.span.ReactFragmentIndexSpan
import com.facebook.react.views.text.internal.span.ReactLinkSpan
import com.facebook.react.views.text.internal.span.ReactSpan
import com.facebook.react.views.text.internal.span.TextInlineViewPlaceholderSpan
import kotlin.random.Random
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class IndexedSpannableStringTest {

  @Test
  fun `answers every query like SpannableString`() {
    repeat(200) { seed ->
      val random = Random(seed)
      val (indexed, plain) = randomTexts(random)

      assertThat(indexed.isIndexed).isTrue()
      assertSameAnswers(indexed, plain, random)
    }
  }

  @Test
  fun `answers every query like SpannableString after changes to its spans`() {
    repeat(200) { seed ->
      val random = Random(seed)
      val (indexed, plain) = randomTexts(random)
      repeat(5) {
        changeSpans(random, indexed, plain)

        assertThat(indexed.isIndexed).isFalse()
        assertSameAnswers(indexed, plain, random)
      }
    }
  }

  @Test
  fun `copies have the same spans`() {
    repeat(50) { seed ->
      val random = Random(seed)
      val (indexed, plain) = randomTexts(random)
      val start = random.nextInt(plain.length + 1)
      val end = random.nextInt(start, plain.length + 1)

      assertSameAnswers(SpannableString(indexed), plain, random)
      assertSameAnswers(SpannedString(indexed), plain, random)
      assertSameAnswers(SpannableStringBuilder(indexed), SpannableStringBuilder(plain), random)
      assertSameAnswers(
          indexed.subSequence(start, end) as Spanned,
          plain.subSequence(start, end) as Spanned,
          random,
      )
      assertThat(indexed).isEqualTo(plain).hasSameHashCodeAs(plain)
      assertThat(plain).isEqualTo(indexed)
    }
  }

  @Test
  fun `spans out of order and spans with a priority give up the index`() {
    val overlapping = IndexedSpannableString("some text", 3)
    overlapping.setSpan(ReactFragmentIndexSpan(0), 0, 6, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    overlapping.setSpan(ReactFragmentIndexSpan(1), 3, 9, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    assertThat(overlapping.isIndexed).isTrue()
    assertSameAnswers(overlapping, SpannableString(overlapping), Random(0))

    val nested = IndexedSpannableString("some text", 3)
    nested.setSpan(ReactFragmentIndexSpan(0), 0, 9, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    nested.setSpan(ReactFragmentIndexSpan(1), 3, 6, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    assertThat(nested.isIndexed).isFalse()
    assertSameAnswers(nested, SpannableString(nested), Random(0))

    val prioritized = IndexedSpannableString("some text", 3)
    prioritized.setSpan(ReactFragmentIndexSpan(0), 0, 9, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    prioritized.setSpan(ReactFragmentIndexSpan(1), 0, 9, 1 shl Spanned.SPAN_PRIORITY_SHIFT)
    assertThat(prioritized.isIndexed).isFalse()
    assertSameAnswers(prioritized, SpannableString(prioritized), Random(0))
  }

  @Test
  fun `a span that is set twice gives up the index`() {
    val text = IndexedSpannableString("some text", 3)
    val span = ReactFragmentIndexSpan(0)
    text.setSpan(span, 0, 5, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    text.setSpan(ReactFragmentIndexSpan(1), 0, 5, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    text.setSpan(span, 5, 9, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)

    assertThat(text.isIndexed).isFalse()
    assertSameAnswers(text, SpannableString(text), Random(0))
  }

  @Test
  fun `more fragments than expected give up the index`() {
    val text = IndexedSpannableString("some text", 1)
    text.setSpan(ReactFragmentIndexSpan(0), 0, 5, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    text.setSpan(ReactFragmentIndexSpan(1), 5, 9, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)

    assertThat(text.isIndexed).isFalse()
    assertSameAnswers(text, SpannableString(text), Random(0))
  }

  @Test
  fun `watchers are told about themselves and about changes to other spans`() {
    val (text) = randomTexts(Random(0))
    val watcher = mock(SpanWatcher::class.java)
    val span = ReactFragmentIndexSpan(0)

    text.setSpan(watcher, 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    text.setSpan(span, 0, 1, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    text.setSpan(span, 1, 2, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    text.removeSpan(span)

    verify(watcher).onSpanAdded(text, watcher, 0, text.length)
    verify(watcher).onSpanAdded(text, span, 0, 1)
    verify(watcher).onSpanChanged(text, span, 0, 1, 1, 2)
    verify(watcher).onSpanRemoved(text, span, 1, 2)
  }

  /** The same fragments, some of them empty, with the same spans in both texts. */
  private fun randomTexts(random: Random): Pair<IndexedSpannableString, SpannableString> {
    val lengths =
        List(random.nextInt(1, 40)) { if (random.nextInt(5) == 0) 0 else random.nextInt(8) }
    val string = "x".repeat(lengths.sum())
    val indexed = IndexedSpannableString(string, lengths.size)
    val plain = SpannableString(string)
    var start = 0
    for ((i, length) in lengths.withIndex()) {
      val end = start + length
      val flags =
          if (start == 0) Spanned.SPAN_INCLUSIVE_INCLUSIVE else Spanned.SPAN_EXCLUSIVE_INCLUSIVE
      for (span in randomSpans(random, i)) {
        indexed.setSpan(span, start, end, flags)
        plain.setSpan(span, start, end, flags)
      }
      start = end
    }
    return Pair(indexed, plain)
  }

  private fun randomSpans(random: Random, fragment: Int): List<Any> =
      if (random.nextInt(10) == 0) {
        listOf(TextInlineViewPlaceholderSpan(fragment, 1, 1))
      } else {
        listOf(
                ReactLinkSpan(fragment),
                ReactForegroundColorSpan(fragment),
                ReactAbsoluteSizeSpan(fragment),
                CustomLetterSpacingSpan(1f),
                CustomLineHeightSpan(1f),
                ReactFragmentIndexSpan(fragment),
            )
            .filter { random.nextInt(4) > 0 }
      }

  /** Adds, moves or removes a span of both texts. */
  private fun changeSpans(random: Random, vararg texts: Spannable) {
    val spans = texts[0].getSpans(0, texts[0].length, Any::class.java)
    val span =
        if (spans.isEmpty() || random.nextInt(3) == 0) ReactForegroundColorSpan(0)
        else spans[random.nextInt(spans.size)]
    val start = random.nextInt(texts[0].length + 1)
    val end = random.nextInt(start, texts[0].length + 1)
    val priority =
        if (random.nextBoolean()) random.nextInt(3) shl Spanned.SPAN_PRIORITY_SHIFT else 0
    val remove = random.nextInt(3) == 0
    for (text in texts) {
      if (remove) text.removeSpan(span)
      else text.setSpan(span, start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE or priority)
    }
  }

  private fun assertSameAnswers(actual: Spanned, expected: Spanned, random: Random) {
    assertThat(actual.toString()).isEqualTo(expected.toString())
    val spans = expected.getSpans(0, expected.length, Any::class.java)
    for (span in spans.toList() + spans.toList().shuffled(random) + ReactFragmentIndexSpan(-1)) {
      assertThat(actual.getSpanStart(span)).isEqualTo(expected.getSpanStart(span))
      assertThat(actual.getSpanEnd(span)).isEqualTo(expected.getSpanEnd(span))
      assertThat(actual.getSpanFlags(span)).isEqualTo(expected.getSpanFlags(span))
    }
    for (type in TYPES) {
      repeat(20) {
        val start = random.nextInt(-1, expected.length + 2)
        val end = if (random.nextInt(4) == 0) start else random.nextInt(-1, expected.length + 2)
        val actualSpans = actual.getSpans(start, end, type)
        assertThat(actualSpans)
            .describedAs("getSpans(%d, %d, %s)", start, end, type.simpleName)
            .containsExactly(*expected.getSpans(start, end, type))
        assertThat(actualSpans.javaClass.componentType).isEqualTo(type)
        assertThat(actual.nextSpanTransition(start, end, type))
            .describedAs("nextSpanTransition(%d, %d, %s)", start, end, type.simpleName)
            .isEqualTo(expected.nextSpanTransition(start, end, type))
      }
    }
  }

  private companion object {
    val TYPES =
        listOf(
            Any::class.java,
            CharacterStyle::class.java,
            ClickableSpan::class.java,
            CustomLineHeightSpan::class.java,
            LineHeightSpan::class.java,
            MetricAffectingSpan::class.java,
            ParagraphStyle::class.java,
            ReactAbsoluteSizeSpan::class.java,
            ReactFragmentIndexSpan::class.java,
            ReactSpan::class.java,
            ReplacementSpan::class.java,
            SpanWatcher::class.java,
            TextInlineViewPlaceholderSpan::class.java,
        )
  }
}
