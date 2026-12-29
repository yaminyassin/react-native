/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.modules.network

import com.facebook.common.logging.FLog
import com.facebook.react.common.ReactConstants
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.Charset
import java.nio.charset.CharsetDecoder
import java.nio.charset.StandardCharsets

/**
 * Class to decode encoded strings from byte array chunks. As in different encodings single
 * character could take up to 4 characters byte array passed to decode could have parts of the
 * characters which can't be correctly decoded.
 *
 * This class is designed in assumption that original byte stream is correctly formatted string in
 * given encoding. Otherwise some parts of the data won't be decoded.
 */
internal class ProgressiveStringDecoder(charset: Charset) {
  private val decoder: CharsetDecoder = charset.newDecoder()
  private var utf8Output: CharBuffer? = null
  private var remainder: ByteArray? = null

  /**
   * Parses data to String If there is a partial multi-byte symbol on the edge of the String it get
   * saved to the reminder and added to the string on the decodeNext call.
   *
   * @param data The byte array containing the encoded string data.
   * @param initialLength The number of valid bytes in the provided data array that should be
   *   decoded.
   * @return The decoded string. If decoding fails, an empty string is returned.
   */
  fun decodeNext(data: ByteArray, initialLength: Int): String {
    var length = initialLength
    var decodeData: ByteArray = data

    remainder?.let { r ->
      decodeData = ByteArray(r.size + length)
      System.arraycopy(r, 0, decodeData, 0, r.size)
      System.arraycopy(data, 0, decodeData, r.size, length)
      length += r.size
    }

    // Retry a split character with up to three bytes saved for the next chunk.
    for (remainderLength in 0..3) {
      val end = length - remainderLength
      val result = tryDecode(ByteBuffer.wrap(decodeData, 0, end)) ?: continue
      remainder = if (remainderLength > 0) decodeData.copyOfRange(end, length) else null
      return String(result.array(), 0, result.length)
    }

    remainder = null
    FLog.w(ReactConstants.TAG, "failed to decode string from byte array")
    return EMPTY_STRING
  }

  private fun tryDecode(bytes: ByteBuffer): CharBuffer? {
    if (decoder.charset() != StandardCharsets.UTF_8) {
      return try {
        decoder.decode(bytes)
      } catch (_: CharacterCodingException) {
        null
      }
    }

    // UTF-8 needs at most one UTF-16 code unit per input byte. Reuse this response's
    // buffer and check the decoder result instead of throwing on a split character.
    val output =
        utf8Output?.takeIf { it.capacity() >= bytes.remaining() }
            ?: CharBuffer.allocate(bytes.remaining()).also { utf8Output = it }
    output.clear()
    decoder.reset()
    if (!decoder.decode(bytes, output, true).isUnderflow || !decoder.flush(output).isUnderflow) {
      return null
    }
    output.flip()
    return output
  }

  companion object {
    private const val EMPTY_STRING = ""
  }
}
