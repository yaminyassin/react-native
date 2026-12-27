/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION_ERROR") // Conflicting okhttp versions

package com.facebook.react.modules.network

import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.testutils.shadows.ShadowArguments
import com.facebook.testutils.shadows.ShadowInspectorNetworkReporter
import com.facebook.testutils.shadows.ShadowSoLoader
import java.io.Closeable
import java.io.DataInputStream
import java.io.EOFException
import java.io.IOException
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread
import okhttp3.Dispatcher
import okhttp3.Protocol
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.any
import org.mockito.kotlin.anyOrNull
import org.mockito.kotlin.mock
import org.mockito.kotlin.whenever
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock

/**
 * Tests how many requests [NetworkingModule] runs at once, with a local server that counts them.
 * [Http2RequestLimiterTest] tests the exact numbers.
 */
@Config(
    shadows =
        [ShadowArguments::class, ShadowSoLoader::class, ShadowInspectorNetworkReporter::class],
)
@RunWith(RobolectricTestRunner::class)
class NetworkingModuleConcurrencyTest {

  private val server = TestServer()
  private val context: ReactApplicationContext = mock()
  private lateinit var networkingModule: NetworkingModule

  /** The protocol of the next requests. */
  private var protocol = Protocol.H2_PRIOR_KNOWLEDGE

  private var lastRequestId = 0
  private val started = CopyOnWriteArrayList<Int>()

  /** The error of every finished request by its ID, or an empty string. */
  private val finished = ConcurrentHashMap<Int, String>()

  @Before
  fun setUp() {
    whenever(context.applicationContext).thenReturn(RuntimeEnvironment.getApplication())
    whenever(context.hasActiveReactInstance()).thenReturn(true)
    whenever(context.emitDeviceEvent(any(), anyOrNull())).thenAnswer { invocation ->
      if (invocation.arguments[0] == "didCompleteNetworkResponse") {
        val event = invocation.arguments[1] as ReadableArray
        finished[event.getInt(0)] = event.getString(1).orEmpty()
      }
      null
    }
    OkHttpClientProvider.setOkHttpClientFactory(null)
    NetworkingModule.setCustomClientBuilder { builder ->
      builder.protocols(listOf(protocol)).addInterceptor { chain ->
        started.add(chain.request().tag() as Int)
        chain.proceed(chain.request())
      }
    }
    networkingModule = NetworkingModule(context)
  }

  @After
  fun tearDown() {
    networkingModule.invalidate()
    server.close()
    NetworkingModule.setCustomClientBuilder(null)
    OkHttpClientProvider.setOkHttpClientFactory(null)
  }

  @Test
  fun http1HostKeepsTheDefaultLimit() {
    protocol = Protocol.HTTP_1_1
    send(12)

    assertThat(answerInWaves()).containsExactly(5, 5, 2)
    assertThat(server.connectionCount).isEqualTo(5)
  }

  @Test
  fun http2HostRunsMoreRequestsAtOnceAfterItsFirstAnswers() {
    send(40)

    val waves = answerInWaves()

    assertThat(waves.first()).isEqualTo(5)
    // On a busy machine, not all answers may count as quick
    assertThat(waves.maxOrNull()).isBetween(9, 16)
    assertThat(server.connectionCount).isLessThanOrEqualTo(5)
  }

  @Test
  fun changeToHttp1BringsTheDefaultLimitBack() {
    warmUp()
    server.closeConnections()
    protocol = Protocol.HTTP_1_1

    send(12)

    assertThat(answerInWaves()).containsExactly(5, 5, 2)
  }

  /** The new connection has not shown yet that it can share, or that the server can take more. */
  @Test
  fun newConnectionAfterASilentOneStartsWithTheDefaultLimit() {
    warmUp()
    send(5)
    assertThat(server.awaitRequests(5)).isEqualTo(5)
    ShadowSystemClock.advanceBy(Duration.ofSeconds(5))

    send(12)

    assertThat(server.awaitRequests(5 + 5)).isEqualTo(5 + 5)
    answerUntilFinished()
    assertThat(finished.values).containsOnly("")
  }

  @Test
  fun serverNeverGetsMoreRequestsThanAConnectionAccepts() {
    server.maxStreams = 6
    send(60)

    answerUntilFinished()

    assertThat(server.refusedCount).isEqualTo(0)
    assertThat(finished.values).containsOnly("")
  }

  @Test
  fun cancellingFindsWaitingAndRunningRequests() {
    warmUp()
    val ids = send(20)
    val running = server.awaitRequests(10)
    assertThat(running).isBetween(6, 10)

    networkingModule.abortRequest(ids.first().toDouble())
    networkingModule.abortRequest(ids.last().toDouble())

    assertThat(server.awaitResets(1)).isEqualTo(1)
    assertThat(server.awaitRequests(running)).isEqualTo(running) // The next one took its place
    answerUntilFinished()
    assertThat(finished.filterValues { it != "" }.keys).containsOnly(ids.first(), ids.last())
    assertThat(server.requestCount).isEqualTo(lastRequestId - 1) // Never got the waiting one

    send(20)
    server.awaitRequests(10)
    networkingModule.invalidate()

    // It cancels one after the other, so waiting requests can start before it's their turn
    await { server.awaitRequests(0) == 0 }
    assertThat(server.awaitRequests(0)).isEqualTo(0)
  }

  @Test
  fun clientsOfTheAppKeepTheirLimit() {
    val dispatcher = Dispatcher().apply { maxRequestsPerHost = 2 }
    val client = OkHttpClientProvider.createClientBuilder().dispatcher(dispatcher).build()

    networkingModule = NetworkingModule(context, null, client, null)
    send(6)
    assertThat(answerInWaves()).containsExactly(2, 2, 2)

    OkHttpClientProvider.setOkHttpClientFactory { client }
    networkingModule = NetworkingModule(context)
    send(6)
    assertThat(answerInWaves()).containsExactly(2, 2, 2)
  }

  /** Lets the server answer two requests, one after the other. */
  private fun warmUp() {
    repeat(2) {
      send(1)
      answerInWaves()
    }
  }

  private fun send(count: Int): List<Int> =
      List(count) {
        val id = ++lastRequestId
        networkingModule.sendRequest(
            "GET",
            "http://127.0.0.1:${server.port}/",
            id.toDouble(),
            JavaOnlyArray(),
            null, /* data */
            "text", /* responseType */
            false, /* useIncrementalUpdates */
            0.0, /* timeout */
            false, /* withCredentials */
        )
        id
      }

  /**
   * Answers all requests the server has, then those that came after them, and so on. Returns how
   * many there were each time, and checks that they started in the order in which they were made.
   */
  private fun answerInWaves(): List<Int> {
    val waves = mutableListOf<Int>()
    while (finished.size < lastRequestId && waves.size < lastRequestId) {
      waves.add(server.awaitRequests(1))
      val startedCount = started.size
      assertThat(started.take(startedCount).sorted()).isEqualTo((1..startedCount).toList())
      server.answer()
      await { finished.size == startedCount }
    }
    return waves
  }

  private fun answerUntilFinished() {
    await {
      server.answer()
      finished.size == lastRequestId
    }
  }

  /** Speaks as much HTTP/1.1 and HTTP/2 as these tests need, and answers when it's told to. */
  private class TestServer : Closeable {
    private class Request(val connection: OutputStream, val stream: Int)

    private val serverSocket = ServerSocket(0, 100, InetAddress.getLoopbackAddress())
    private val sockets = CopyOnWriteArrayList<Socket>()

    /** The requests that have no answer yet. */
    private val requests = CopyOnWriteArrayList<Request>()

    val port: Int = serverSocket.localPort
    val connectionCount: Int
      get() = sockets.size

    @Volatile var requestCount = 0
    @Volatile private var resetCount = 0

    /** How many requests a connection accepts at once, and how many came on top of that. */
    @Volatile var maxStreams = 100
    @Volatile var refusedCount = 0

    init {
      thread(isDaemon = true) {
        ignoreClosed {
          while (true) {
            val socket = serverSocket.accept()
            sockets.add(socket)
            thread(isDaemon = true) { ignoreClosed { serve(socket) } }
          }
        }
      }
    }

    /** Waits for [count] requests without an answer. Returns how many there are at the end. */
    fun awaitRequests(count: Int): Int = awaitCount(count) { requests.size }

    fun awaitResets(count: Int): Int = awaitCount(count) { resetCount }

    fun answer() {
      for (request in requests) {
        requests.remove(request)
        if (request.stream > 0) {
          val status = byteArrayOf(0x88.toByte()) // 200
          request.connection.writeFrame(HEADERS, END_HEADERS or END_STREAM, request.stream, status)
        } else {
          val response = "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"
          request.connection.write(response.toByteArray())
        }
      }
    }

    fun closeConnections() {
      sockets.forEach { it.close() }
      sockets.clear()
      Thread.sleep(3 * SETTLE_MS) // For the client to notice
    }

    override fun close() {
      serverSocket.close()
      sockets.forEach { it.close() }
    }

    private fun serve(socket: Socket) {
      val input = DataInputStream(socket.getInputStream().buffered())
      val output = socket.getOutputStream()
      var line = input.readHttpLine()
      if (line == "PRI * HTTP/2.0") {
        serveHttp2(input, output)
      }
      while (true) {
        if (line.isEmpty()) { // The end of the headers
          addRequest(Request(output, 0))
        }
        line = input.readHttpLine()
      }
    }

    private fun serveHttp2(input: DataInputStream, output: OutputStream) {
      repeat(3) { input.readHttpLine() } // The rest of the connection preface
      val settings = byteArrayOf(0, MAX_CONCURRENT_STREAMS) + maxStreams.toBytes()
      output.writeFrame(SETTINGS, 0, 0, settings)
      while (true) {
        val length = (input.readUnsignedByte() shl 16) or input.readUnsignedShort()
        val type = input.readUnsignedByte()
        val flags = input.readUnsignedByte()
        val stream = input.readInt()
        input.readFully(ByteArray(length))
        when (type) {
          HEADERS -> addRequest(Request(output, stream))
          RST_STREAM -> {
            requests.removeAll { it.connection === output && it.stream == stream }
            resetCount++
          }
          SETTINGS ->
              if (flags and ACK == 0) {
                output.writeFrame(SETTINGS, ACK, 0, ByteArray(0))
              }
        }
      }
    }

    @Synchronized
    private fun addRequest(request: Request) {
      requestCount++
      requests.add(request)
      if (requests.count { it.connection === request.connection } > maxStreams) {
        refusedCount++
      }
    }
  }

  private companion object {
    /** How long a server waits for requests that shouldn't come. */
    const val SETTLE_MS = 100L

    const val HEADERS = 0x1
    const val RST_STREAM = 0x3
    const val SETTINGS = 0x4
    const val MAX_CONCURRENT_STREAMS: Byte = 0x3
    const val END_STREAM = 0x1
    const val ACK = 0x1
    const val END_HEADERS = 0x4

    fun await(condition: () -> Boolean) {
      val end = System.nanoTime() + 10_000_000_000
      while (!condition() && System.nanoTime() < end) {
        Thread.sleep(5)
      }
    }

    fun awaitCount(count: Int, current: () -> Int): Int {
      await { current() >= count }
      do {
        val last = current()
        Thread.sleep(SETTLE_MS)
      } while (current() != last)
      return current()
    }

    fun ignoreClosed(block: () -> Unit) {
      try {
        block()
      } catch (_: IOException) {
        // Closed by the client or by the test
      }
    }

    fun DataInputStream.readHttpLine(): String {
      val line = StringBuilder()
      while (true) {
        when (val byte = read()) {
          -1 -> throw EOFException()
          '\n'.code -> return line.removeSuffix("\r").toString()
          else -> line.append(byte.toChar())
        }
      }
    }

    fun OutputStream.writeFrame(type: Int, flags: Int, stream: Int, payload: ByteArray) {
      val length = payload.size.toBytes().copyOfRange(1, 4)
      val header = length + byteArrayOf(type.toByte(), flags.toByte()) + stream.toBytes()
      synchronized(this) { write(header + payload) }
    }

    fun Int.toBytes(): ByteArray = ByteBuffer.allocate(4).putInt(this).array()
  }
}
