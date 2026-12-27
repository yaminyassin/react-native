/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION_ERROR") // Conflicting okhttp versions

package com.facebook.react.modules.network

import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.SocketFactory
import javax.net.ssl.SSLSocket
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import okio.AsyncTimeout

/**
 * Lets a request go on with another address of its host when the first one does not answer, like
 * iOS and OkHttp 5 do ("Happy Eyeballs", RFC 8305).
 *
 * OkHttp 3 and 4 try the addresses of a host one after the other. If nothing answers at the first
 * one, for example because IPv6 is set up but broken, Android only gives up after more than two
 * minutes. Here, a socket that is still waiting after [DELAY_MS] looks for an address that OkHttp
 * has not tried yet and that works. Only if there is one, the socket gives up, and OkHttp goes on
 * with the next address. Otherwise the socket waits as long as before.
 *
 * An address works if a server with a valid certificate for the host answers there. This cannot be
 * checked without TLS, so requests without TLS connect without the fallback. If the server then
 * closes the connection instead of answering the request, the request goes back to the address that
 * the socket gave up. Only GET and HEAD requests do this after they were sent, because the server
 * may have acted on others.
 *
 * This has no effect with OkHttp 5, because it does not connect on the thread that looks up the
 * addresses.
 */
internal object AddressFallback {
  /** Recommended by RFC 8305. */
  private const val DELAY_MS = 250L
  private const val CHECK_TIMEOUT_MS = 2_000

  /** Requests that change nothing on a server, so two servers can get them. */
  private val REPEATABLE_METHODS = setOf("GET", "HEAD")

  /** The call that is waiting for its response on the current thread. */
  private val currentCall = ThreadLocal<CallState?>()

  private val executor =
      Executors.newCachedThreadPool { task ->
        Thread(task, "AddressFallback").apply { isDaemon = true }
      }

  /**
   * Returns a copy of [client] with this fallback. It keeps the event listeners of the app, and
   * calls that have one connect without the fallback.
   *
   * Returns [client] itself if it has its own sockets, or if it must not retry: then OkHttp does
   * not go on with the next address, and a socket that gives up would fail the request.
   */
  fun install(
      client: OkHttpClient,
      createSocket: () -> FallbackSocket = ::FallbackSocket,
  ): OkHttpClient {
    if (
        !client.retryOnConnectionFailure() || client.socketFactory() != SocketFactory.getDefault()
    ) {
      return client
    }
    val eventListenerFactory = client.eventListenerFactory()
    val addressListener = AddressListener(client)
    return client
        .newBuilder()
        .eventListenerFactory { call ->
          val listener = eventListenerFactory.create(call)
          if (listener === EventListener.NONE) addressListener else listener
        }
        .socketFactory(FallbackSocketFactory(createSocket))
        .addInterceptor(::intercept)
        .build()
  }

  private fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val state = CallState()
    // An interceptor of the app can make a call while the current one is waiting for it.
    val outerState = currentCall.get()
    currentCall.set(state)
    try {
      return chain.proceed(request)
    } catch (e: IOException) {
      // Like in OkHttp, a timeout only ends the call once the request was sent.
      val canGoBack =
          !state.hasSentRequest ||
              (request.method() in REPEATABLE_METHODS &&
                  !state.hasResponse &&
                  e !is InterruptedIOException)
      if (!state.hasGivenUpAddress || !canGoBack) {
        throw e
      }
      // Without a current call, this waits for the first address as long as it takes.
      currentCall.remove()
      return chain.proceed(request)
    } finally {
      currentCall.set(outerState)
    }
  }

  private class AddressListener(private val client: OkHttpClient) : EventListener() {
    override fun dnsEnd(call: Call, domainName: String, inetAddressList: List<InetAddress>) {
      if (call.request().url().isHttps) {
        currentCall.get()?.host = Host(client, domainName, inetAddressList.toMutableList())
      }
    }

    override fun requestHeadersStart(call: Call) {
      currentCall.get()?.hasSentRequest = true
    }

    override fun responseHeadersEnd(call: Call, response: Response) {
      currentCall.get()?.hasResponse = true
    }
  }

  private class CallState {
    /** The host that the call is connecting to. */
    var host: Host? = null
    var hasGivenUpAddress = false
    var hasSentRequest = false
    var hasResponse = false
  }

  private class FallbackSocketFactory(private val newSocket: () -> Socket) : SocketFactory() {
    override fun createSocket(): Socket = newSocket()

    override fun createSocket(host: String?, port: Int): Socket = Socket(host, port)

    override fun createSocket(
        host: String?,
        port: Int,
        localHost: InetAddress?,
        localPort: Int,
    ): Socket = Socket(host, port, localHost, localPort)

    override fun createSocket(host: InetAddress?, port: Int): Socket = Socket(host, port)

    override fun createSocket(
        address: InetAddress?,
        port: Int,
        localAddress: InetAddress?,
        localPort: Int,
    ): Socket = Socket(address, port, localAddress, localPort)
  }

  private class Host(
      private val client: OkHttpClient,
      private val name: String,
      val untriedAddresses: MutableList<InetAddress>,
  ) {
    /** Has worked while another address did not answer. */
    @Volatile var workingAddress: InetAddress? = null

    /** Whether OkHttp would send a request for this host over [socket]. */
    fun isServedOver(socket: Socket): Boolean =
        (client.sslSocketFactory().createSocket(socket, name, socket.port, true) as SSLSocket).use {
          it.startHandshake()
          client.certificatePinner().check(name, it.session.peerCertificates.toList())
          client.hostnameVerifier().verify(name, it.session)
        }
  }

  internal open class FallbackSocket : Socket() {
    override fun connect(endpoint: SocketAddress, timeout: Int) {
      val address = (endpoint as? InetSocketAddress)?.address
      val call = currentCall.get()
      val host = call?.host
      if (
          address == null ||
              host == null ||
              !host.untriedAddresses.remove(address) ||
              host.untriedAddresses.isEmpty()
      ) {
        connectDirectly(endpoint, timeout)
        return
      }

      val search = Search(this, host, address, endpoint.port)
      search.start()
      val result = runCatching { connectDirectly(endpoint, timeout) }
      if (search.end()) {
        call.hasGivenUpAddress = true
        throw ConnectException("$address does not answer, but ${host.workingAddress} does")
      }
      result.getOrThrow()
    }

    /** Connects without a fallback. */
    open fun connectDirectly(endpoint: SocketAddress, timeout: Int): Unit =
        super.connect(endpoint, timeout)
  }

  /** Closes [socket] if another address works while the socket is waiting. */
  private class Search(
      private val socket: Socket,
      private val host: Host,
      address: InetAddress,
      private val port: Int,
  ) : AsyncTimeout(), Runnable {
    // Starts with the other IP version, because usually one of the two is broken as a whole.
    private val addresses =
        host.untriedAddresses.sortedWith(
            compareBy({ it != host.workingAddress }, { it.javaClass == address.javaClass })
        )
    private val ended = CountDownLatch(1)
    private val isDecided = AtomicBoolean()
    @Volatile private var check: Socket? = null

    fun start() {
      if (addresses.first() == host.workingAddress) {
        executor.execute(this)
      } else {
        timeout(DELAY_MS, TimeUnit.MILLISECONDS)
        enter()
      }
    }

    override fun timedOut() {
      executor.execute(this)
    }

    override fun run() {
      var delay = DELAY_MS
      do {
        val workingAddress = addresses.firstOrNull { !isDecided.get() && works(it) }
        if (workingAddress != null) {
          host.workingAddress = workingAddress
          if (!isDecided.getAndSet(true)) {
            socket.closeQuietly()
          }
          return
        }
        delay *= 2
      } while (!ended.await(delay, TimeUnit.MILLISECONDS))
    }

    /** Ends the search. Returns whether it has closed the socket. */
    fun end(): Boolean {
      exit()
      val hasClosedSocket = isDecided.getAndSet(true)
      ended.countDown()
      check?.closeQuietly()
      return hasClosedSocket
    }

    private fun works(address: InetAddress): Boolean =
        try {
          Socket().use {
            check = it
            it.soTimeout = CHECK_TIMEOUT_MS
            it.connect(InetSocketAddress(address, port), CHECK_TIMEOUT_MS)
            address == host.workingAddress || host.isServedOver(it)
          }
        } catch (_: Exception) { // On Android 8.0 this can also be a ClassCastException.
          false
        }

    private fun Socket.closeQuietly() {
      try {
        close()
      } catch (_: IOException) {}
    }
  }
}
