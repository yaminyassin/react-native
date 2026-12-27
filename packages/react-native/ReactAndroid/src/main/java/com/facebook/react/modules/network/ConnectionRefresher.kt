/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION_ERROR") // Conflicting okhttp versions

package com.facebook.react.modules.network

import android.os.SystemClock
import android.util.LruCache
import java.io.IOException
import java.util.Collections
import java.util.WeakHashMap
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/**
 * Creates calls that open a new connection when their host has stopped answering.
 *
 * An open connection can die without notice, for example when the phone has no signal for a while,
 * or when a router forgets the connection. OkHttp keeps sending HTTP/2 requests over it, no matter
 * how many of them have timed out. It only stops when Android gives up the connection, which takes
 * about 15 minutes.
 *
 * Here, a request does not use the open connections of its host if earlier requests have waited for
 * [Host.maxSilenceMs] since the last answer. Requests that are already running stay as they are.
 */
internal object ConnectionRefresher {
  private const val MAX_HOSTS = 1_000
  private const val MIN_SILENCE_MS = 5_000L
  private const val MAX_SILENCE_MS = 40_000L
  private const val MAX_DISPATCHERS_PER_HOST = 3

  /** By connection pool, because an app can use the same connections for requests and images. */
  private val pools = WeakHashMap<ConnectionPool, Hosts>()

  /**
   * Enqueue the call right away: which connections it may use depends on the time of this.
   *
   * @param maxRequestsPerHost how many requests may start before a new connection has answered. For
   *   connections that have, [Http2RequestLimiter] sets a higher limit in the dispatcher.
   */
  fun newCall(
      client: OkHttpClient,
      request: Request,
      maxRequestsPerHost: Int = client.dispatcher().maxRequestsPerHost,
  ): Call {
    val startedRequest = start(client, request, maxRequestsPerHost)
    return StartedCall(startedRequest.client.newCall(request), startedRequest)
  }

  private class StartedCall(
      private val call: Call,
      private val startedRequest: StartedRequest,
  ) : Call by call {
    override fun enqueue(responseCallback: Callback) {
      call.enqueue(
          object : Callback {
            override fun onFailure(call: Call, e: IOException) {
              startedRequest.end(hasAnswer = false)
              responseCallback.onFailure(call, e)
            }

            override fun onResponse(call: Call, response: Response) {
              // An answer from the cache says nothing about the host.
              startedRequest.end(hasAnswer = response.networkResponse() != null)
              responseCallback.onResponse(call, response)
            }
          }
      )
    }
  }

  /** Cancels the call with this tag if it is not in the dispatcher of [client]. */
  fun cancelTag(client: OkHttpClient, tag: Any) {
    val dispatchers = synchronized(this) { pools[client.connectionPool()]?.dispatchers?.toList() }
    dispatchers
        ?.flatMap { it.queuedCalls() + it.runningCalls() }
        ?.find { it.request().tag() == tag }
        ?.cancel()
  }

  /**
   * [request] has to use [StartedRequest.client], and [StartedRequest.end] has to be called when it
   * gets an answer or fails.
   */
  @Synchronized
  fun start(
      client: OkHttpClient,
      request: Request,
      maxRequestsPerHost: Int = client.dispatcher().maxRequestsPerHost,
  ): StartedRequest {
    val hosts = pools.getOrPut(client.connectionPool(), ::Hosts)
    val host = hosts["${request.url().host()}:${request.url().port()}"]
    host.onStart(client, request, hosts.dispatchers, maxRequestsPerHost)
    host.dispatcher?.let { hosts.dispatchers += it }
    return StartedRequest(host.refresh(client), host)
  }

  class StartedRequest(val client: OkHttpClient, private val host: Host) {
    private val generation = host.generation

    fun end(hasAnswer: Boolean) {
      synchronized(ConnectionRefresher) { host.onEnd(generation, hasAnswer) }
    }
  }

  private class Hosts : LruCache<String, Host>(MAX_HOSTS) {
    /** The ones that [Host.dispatcher] had, as long as they are used. */
    val dispatchers: MutableSet<Dispatcher> = Collections.newSetFromMap(WeakHashMap())

    override fun create(name: String): Host = Host()
  }

  class Host {
    /** Requests only use connections that were opened by requests of the same generation. */
    var generation: Int = 0
      private set

    /**
     * Runs new requests while silent ones are still running in the dispatcher of the client. A
     * dispatcher only runs a few requests per host at once, and silent ones can take all places.
     */
    var dispatcher: Dispatcher? = null
      private set

    /** How many requests of this generation have no answer yet. */
    private var waitingRequests = 0

    /** How long there have been waiting requests since the last answer. */
    private var silenceMs = 0L

    private var lastUpdateMs = 0L
    private var hasAnswered = false
    private var maxSilenceMs = MIN_SILENCE_MS
    private var suspectedGeneration: Int? = null

    fun onStart(
        client: OkHttpClient,
        request: Request,
        dispatchers: Set<Dispatcher>,
        maxRequestsPerHost: Int,
    ) {
      updateSilence()
      val hostName = request.url().host()
      // Without any answer so far, the connection may still be opening on a slow network, or the
      // server may be overloaded. Yet another connection would make both worse.
      if (silenceMs >= if (hasAnswered) maxSilenceMs else MAX_SILENCE_MS) {
        // Otherwise a server that answers none or only some of its requests would get more and more
        // of them at once.
        if (
            hasAnswered &&
                dispatchers.count { it.isRunningRequestsTo(hostName) } < MAX_DISPATCHERS_PER_HOST
        ) {
          dispatcher = newDispatcher(client.dispatcher(), maxRequestsPerHost)
        }
        suspectedGeneration = generation++
        waitingRequests = 0
        silenceMs = 0
        hasAnswered = false
      }
      if (dispatcher != null && !client.dispatcher().isRunningRequestsTo(hostName)) {
        // Apps and test tools can look into the dispatcher of the client.
        dispatcher = null
      }
      waitingRequests++
    }

    fun onEnd(endedGeneration: Int, hasAnswer: Boolean) {
      if (endedGeneration == generation) {
        updateSilence()
        waitingRequests--
        if (hasAnswer) {
          silenceMs = 0
          hasAnswered = true
        }
      } else if (hasAnswer && endedGeneration == suspectedGeneration) {
        // The connection was not dead. Wait longer next time, because the server may just be slow.
        maxSilenceMs = minOf(2 * maxSilenceMs, MAX_SILENCE_MS)
        suspectedGeneration = null
      }
    }

    private fun updateSilence() {
      val now = SystemClock.elapsedRealtime()
      if (waitingRequests > 0) {
        silenceMs += now - lastUpdateMs
      }
      lastUpdateMs = now
    }

    fun refresh(client: OkHttpClient): OkHttpClient =
        if (generation == 0) {
          client
        } else {
          client
              .newBuilder()
              .proxyAuthenticator(GenerationAuthenticator(client.proxyAuthenticator(), generation))
              .dispatcher(dispatcher ?: client.dispatcher())
              .build()
        }

    private fun newDispatcher(dispatcher: Dispatcher, maxRequestsPerHost: Int): Dispatcher =
        Dispatcher(dispatcher.executorService()).also {
          it.maxRequests = dispatcher.maxRequests
          it.maxRequestsPerHost = maxRequestsPerHost
        }

    private fun Dispatcher.isRunningRequestsTo(host: String): Boolean =
        runningCalls().any { it.request().url().host() == host }
  }

  /**
   * Keeps the connections of two generations apart: OkHttp only sends a request over a connection
   * with an equal [okhttp3.Address], and the authenticator for proxies is a part of it.
   */
  private data class GenerationAuthenticator(
      private val proxyAuthenticator: Authenticator,
      private val generation: Int,
  ) : Authenticator by proxyAuthenticator
}
