/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION_ERROR") // Conflicting okhttp versions

package com.facebook.react.modules.network

import com.facebook.react.common.SystemClock
import java.io.IOException
import java.io.InterruptedIOException
import okhttp3.Connection
import okhttp3.Dispatcher
import okhttp3.Interceptor
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response

/**
 * Lets a host run more requests at once than OkHttp's default of 5 while they share an HTTP/2
 * connection.
 *
 * The default is meant for HTTP/1.1, where every request at once needs a connection of its own.
 * Over HTTP/2 it only makes requests wait for each other. Two rules keep everything else as it was:
 * - At most 5 requests of a host start outside of the HTTP/2 connection that has answered before.
 *   So they don't open more connections at once, and a new connection doesn't get more requests
 *   before the server has told how many it accepts. Only if that connection breaks can more be
 *   opened at once: OkHttp repeats all requests that ran on it right away.
 * - Every quick answer allows one more request at once, and every slow one takes one away. On a
 *   slow network, more requests would only slow each other down and run into their timeouts.
 *
 * All requests stay on the [dispatcher] of the client, which also limits those of all hosts
 * together. It has one limit that applies to every host, so that follows the most limited host that
 * has requests waiting.
 */
internal class Http2RequestLimiter(private val dispatcher: Dispatcher) {

  /** The limit of the [dispatcher] before this changes it. */
  val defaultLimit: Int = dispatcher.maxRequestsPerHost
  private val hosts = HashMap<String, Host>()

  private inner class Host {
    /** The number of requests that wait or run. */
    var requests = 0

    /** The running requests that can share their connection. */
    val sharing = HashSet<TrackedRequest>()

    /** The connection of the last answer that came over one that can be shared. */
    var connection: Connection? = null

    /** How many requests may share [connection] at once. Null before the first answer. */
    var sharedLimit: Int? = null

    val limit: Int
      get() =
          minOf(
              sharedLimit ?: defaultLimit,
              defaultLimit + sharing.count { it.connection === connection },
          )

    fun adaptSharedLimit(quick: Boolean) {
      // The first answer decides where to start, so a slow network doesn't get more requests at all
      val last = sharedLimit ?: if (quick) FIRST_SHARED_LIMIT else defaultLimit
      sharedLimit = (if (quick) last + 1 else last - 1).coerceIn(defaultLimit, MAX_SHARED_LIMIT)
    }
  }

  /** A network interceptor for the client of one request, to see which connections it uses. */
  inner class TrackedRequest : Interceptor {
    private lateinit var host: Host
    private var isLargeUpload = false
    private var sentAt = Long.MAX_VALUE

    /** The connection of a running request if others can share it. */
    var connection: Connection? = null
      private set

    /** To be called right before the request is enqueued. */
    fun onEnqueue(request: Request) {
      isLargeUpload = (request.body()?.contentLength() ?: 0L) !in 0L..LARGE_UPLOAD_BYTES
      synchronized(hosts) {
        // Start again after a connection was closed. The next one can be on a slower network.
        hosts.values.removeAll { it.requests == 0 && it.connection?.socket()?.isClosed != false }
        host = hosts.getOrPut(request.url().host()) { Host() }
        if (host.requests < defaultLimit) {
          // The next answers can be much larger than the last ones, so don't start with too many
          host.sharedLimit = host.sharedLimit?.coerceAtMost(FIRST_SHARED_LIMIT)
        }
        host.requests++
        updateDispatcher()
      }
    }

    override fun intercept(chain: Interceptor.Chain): Response {
      synchronized(hosts) {
        connection =
            chain.connection()?.takeIf { !isLargeUpload && it.protocol() in HTTP_2_PROTOCOLS }
        if (connection != null) {
          host.sharing.add(this)
        } else {
          host.sharing.remove(this)
          host.sharedLimit = defaultLimit
        }
        updateDispatcher()
      }
      sentAt = SystemClock.currentTimeMillis()
      return chain.proceed(chain.request())
    }

    /** To be called when the body has been read. */
    fun onResponse(response: Response) {
      val waited = response.receivedResponseAtMillis() - response.sentRequestAtMillis()
      val read = SystemClock.currentTimeMillis() - response.receivedResponseAtMillis()
      onFinished {
        // There is none for HTTP/1.1, a large upload or an answer from the cache
        if (connection != null) {
          host.connection = connection
          host.adaptSharedLimit(quick = read <= waited && waited + read <= QUICK_ANSWER_MS)
        }
      }
    }

    fun onFailure(e: IOException) {
      val isTimeout = e is InterruptedIOException
      // Apps often use an AbortController instead of the timeout of the request
      val isLate = SystemClock.currentTimeMillis() - sentAt > QUICK_ANSWER_MS
      onFinished {
        if (isTimeout || isLate) {
          host.adaptSharedLimit(quick = false)
        }
      }
    }

    private inline fun onFinished(adapt: () -> Unit) {
      synchronized(hosts) {
        adapt()
        host.requests--
        host.sharing.remove(this)
        updateDispatcher()
      }
    }
  }

  private fun updateDispatcher() {
    val limit =
        hosts.values.minOfOrNull { if (it.requests > it.limit) it.limit else MAX_SHARED_LIMIT }
            ?: MAX_SHARED_LIMIT
    if (dispatcher.maxRequestsPerHost != limit) {
      dispatcher.maxRequestsPerHost = limit // Starts waiting requests
    }
  }

  private companion object {
    const val FIRST_SHARED_LIMIT = 10
    const val MAX_SHARED_LIMIT = 16 // A quarter of the dispatcher's total for all hosts
    const val QUICK_ANSWER_MS = 1_000L
    const val LARGE_UPLOAD_BYTES = 64L * 1_024
    val HTTP_2_PROTOCOLS = setOf(Protocol.HTTP_2, Protocol.H2_PRIOR_KNOWLEDGE)
  }
}
