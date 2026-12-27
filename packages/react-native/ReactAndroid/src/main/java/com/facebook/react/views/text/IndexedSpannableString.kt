/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.text

import android.text.SpanWatcher
import android.text.SpannableString
import android.text.Spanned
import androidx.annotation.VisibleForTesting
import java.lang.reflect.Array as ReflectArray
import kotlin.math.min

/**
 * A [SpannableString] for text with many fragments, which finds the spans of a range without
 * looking at all the others.
 *
 * To lay out and draw text, Android asks for the spans of every style run and every line, and for
 * the range of each of these spans. [SpannableString] looks at all spans of the text for every
 * answer, so the time grows with the square of the number of fragments. The spans of fragments are
 * set in the order of the text, which allows for a binary search.
 *
 * The answers are the same. [SpannableString] still has all spans, as Android copies them from
 * there, and it answers itself when spans are not in order or change after the first query.
 */
internal class IndexedSpannableString(text: String, maxFragments: Int) : SpannableString(text) {

  // Collects the spans until the first query. From then on they can't change without giving up the
  // index, so that threads can share it.
  private var newIndex: SpanIndex? = SpanIndex(maxFragments)
  private var index: SpanIndex? = null

  @get:VisibleForTesting
  internal val isIndexed: Boolean
    get() = completeIndex() != null

  override fun setSpan(what: Any?, start: Int, end: Int, flags: Int) {
    index = null
    if (what is SpanWatcher) {
      newIndex = null
    }
    super.setSpan(what, start, end, flags)
    if (newIndex?.append(what, start, end, flags) == false) {
      newIndex = null
    }
  }

  override fun removeSpan(what: Any?) {
    index = null
    newIndex = null
    super.removeSpan(what)
  }

  override fun <T : Any?> getSpans(start: Int, end: Int, type: Class<T>): Array<T> {
    // SpannableString looks for watchers whenever a span is set. A new index never has any.
    val index = if (type == SpanWatcher::class.java) newIndex ?: index else completeIndex()
    return index?.getSpans(start, end, type) ?: super.getSpans(start, end, type)
  }

  override fun nextSpanTransition(start: Int, limit: Int, type: Class<*>?): Int =
      completeIndex()?.nextSpanTransition(start, limit, type ?: Any::class.java)
          ?: super.nextSpanTransition(start, limit, type)

  override fun getSpanStart(what: Any?): Int =
      completeIndex()?.getSpanStart(what) ?: super.getSpanStart(what)

  override fun getSpanEnd(what: Any?): Int =
      completeIndex()?.getSpanEnd(what) ?: super.getSpanEnd(what)

  override fun getSpanFlags(what: Any?): Int =
      completeIndex()?.getSpanFlags(what) ?: super.getSpanFlags(what)

  private fun completeIndex(): SpanIndex? {
    val newIndex = newIndex
    if (newIndex != null) {
      // Setting a span again moves it, which leaves fewer spans than were added to the index.
      if (newIndex.spanCount == super.getSpans(0, length, Any::class.java).size) {
        index = newIndex
      }
      this.newIndex = null
    }
    return index
  }

  companion object {
    /** With fewer fragments, looking at all spans is as fast as finding them with an index. */
    const val MIN_FRAGMENTS: Int = 16
  }
}

/** Spans by fragment. A fragment is a range with spans that all have the same flags. */
private class SpanIndex(maxFragments: Int) {
  private var fragmentCount = 0
  private val starts = IntArray(maxFragments)
  private val ends = IntArray(maxFragments)
  private val flags = IntArray(maxFragments)

  // The spans of fragment i are those from firstSpans[i] until firstSpans[i + 1].
  private val firstSpans = IntArray(maxFragments + 1)
  private val spans = ArrayList<Any>(maxFragments * 4)
  private val spanClasses = ArrayList<Class<*>>()

  // Android asks for the range of a span right after it got the span, so the search starts at the
  // fragment of the last answer. This is only a hint, so threads may overwrite each other's value.
  private var lastFragment = 0

  val spanCount: Int
    get() = spans.size

  /** Returns false if this span would not be in order. */
  fun append(what: Any?, start: Int, end: Int, spanFlags: Int): Boolean {
    if (what == null) {
      return false
    }
    val last = fragmentCount - 1
    if (last < 0 || start != starts[last] || end != ends[last] || spanFlags != flags[last]) {
      if (
          fragmentCount == starts.size ||
              last >= 0 && (start < starts[last] || end < ends[last]) ||
              spanFlags and Spanned.SPAN_PRIORITY != 0
      ) {
        return false
      }
      starts[fragmentCount] = start
      ends[fragmentCount] = end
      flags[fragmentCount] = spanFlags
      fragmentCount++
    }
    spans.add(what)
    firstSpans[fragmentCount] = spans.size
    if (what.javaClass !in spanClasses) {
      spanClasses.add(what.javaClass)
    }
    return true
  }

  @Suppress("UNCHECKED_CAST")
  fun <T> getSpans(start: Int, end: Int, type: Class<T>): Array<T> {
    var count = 0
    forEachSpan(start, end, type) { count++ }
    val result = ReflectArray.newInstance(type, count) as Array<T>
    if (count > 0) {
      var i = 0
      forEachSpan(start, end, type) { result[i++] = it as T }
    }
    return result
  }

  private inline fun forEachSpan(start: Int, end: Int, type: Class<*>, action: (Any) -> Unit) {
    if (!hasSpans(type)) {
      return
    }
    var i = firstFragmentEndingFrom(start)
    lastFragment = i
    while (i < fragmentCount && starts[i] <= end) {
      // Ranges that only touch each other don't overlap, unless one of them is empty.
      if (starts[i] == ends[i] || start == end || starts[i] != end && ends[i] != start) {
        for (j in firstSpans[i] until firstSpans[i + 1]) {
          val span = spans[j]
          if (type.isInstance(span)) {
            action(span)
          }
        }
      }
      i++
    }
  }

  fun nextSpanTransition(start: Int, limit: Int, type: Class<*>): Int {
    var next = limit
    if (hasSpans(type)) {
      var i = firstFragmentEndingFrom(start)
      while (i < fragmentCount && starts[i] < next) {
        val transition = if (starts[i] > start) starts[i] else ends[i]
        if (transition > start && transition < next && anySpan(i) { type.isInstance(it) }) {
          next = transition
        }
        i++
      }
    }
    return next
  }

  fun getSpanStart(what: Any?): Int {
    val i = fragmentOf(what)
    return if (i < 0) -1 else starts[i]
  }

  fun getSpanEnd(what: Any?): Int {
    val i = fragmentOf(what)
    return if (i < 0) -1 else ends[i]
  }

  fun getSpanFlags(what: Any?): Int {
    val i = fragmentOf(what)
    return if (i < 0) 0 else flags[i]
  }

  private fun fragmentOf(what: Any?): Int {
    val first = lastFragment
    for (i in first until fragmentCount) {
      if (anySpan(i) { it === what }) {
        lastFragment = i
        return i
      }
    }
    for (i in 0 until min(first, fragmentCount)) {
      if (anySpan(i) { it === what }) {
        lastFragment = i
        return i
      }
    }
    return -1
  }

  private inline fun anySpan(fragment: Int, predicate: (Any) -> Boolean): Boolean {
    for (i in firstSpans[fragment] until firstSpans[fragment + 1]) {
      if (predicate(spans[i])) {
        return true
      }
    }
    return false
  }

  private fun hasSpans(type: Class<*>): Boolean {
    for (i in 0 until spanClasses.size) {
      if (type.isAssignableFrom(spanClasses[i])) {
        return true
      }
    }
    return false
  }

  private fun firstFragmentEndingFrom(offset: Int): Int {
    var low = 0
    var high = fragmentCount
    while (low < high) {
      val middle = (low + high) ushr 1
      if (ends[middle] < offset) low = middle + 1 else high = middle
    }
    return low
  }
}
