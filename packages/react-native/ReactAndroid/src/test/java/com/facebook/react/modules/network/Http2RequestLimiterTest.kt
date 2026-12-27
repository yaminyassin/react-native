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
import java.net.Socket
import okhttp3.Connection
import okhttp3.Dispatcher
import okhttp3.MediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.mockito.MockedStatic
import org.mockito.Mockito.mockStatic
import org.mockito.kotlin.any
import org.mockito.kotlin.doReturn
import org.mockito.kotlin.mock

/**
 * Tests the rules of [Http2RequestLimiter]. [NetworkingModuleConcurrencyTest] uses real sockets.
 */
class Http2RequestLimiterTest {

  private val dispatcher = Dispatcher()
  private val limiter = Http2RequestLimiter(dispatcher)
  private val http2Connection = createConnection(Protocol.HTTP_2)
  private val http1Connection = createConnection(Protocol.HTTP_1_1)

  private var now = 1_000_000L
  private lateinit var clock: MockedStatic<SystemClock>

  @Before
  fun setUp() {
    clock = mockStatic(SystemClock::class.java)
    clock.`when`<Long> { SystemClock.currentTimeMillis() }.thenAnswer { now }
  }

  @After
  fun tearDown() {
    clock.close()
  }

  @Test
  fun quickFirstAnswerAllowsSeveralMoreRequests() {
    val requests = enqueue(40)
    assertLimit(5)
    requests.take(5).forEach { it.start(http2Connection) }
    assertLimit(5)

    requests[0].answerQuickly()

    assertLimit(9) // 4 share the connection that has answered, 5 can still open others
    requests.drop(5).take(5).forEach { it.start(http2Connection) }
    assertLimit(11)
  }

  @Test
  fun slowFirstAnswerKeepsTheDefaultLimit() {
    val requests = enqueue(40)
    requests.take(5).forEach { it.start(http2Connection) }

    requests[0].answer(waited = 100, read = 400)

    assertLimit(5)
  }

  @Test
  fun everyQuickAnswerAllowsOneMoreRequestAndEverySlowOneTakesOneAway() {
    val requests = startOnKnownConnection()

    requests[0].answerQuickly()
    assertLimit(11)
    requests[1].answerQuickly()
    assertLimit(12)
    requests[2].answer(waited = 100, read = 400) // The bodies share the bandwidth
    assertLimit(11)
    requests[3].answer(waited = 2_000, read = 10) // Everything takes long
    assertLimit(10)
  }

  @Test
  fun limitStaysBetweenTheDefaultAndTheMaximum() {
    answerOnKnownConnection()
    val requests = enqueue(100)
    requests.take(60).forEach { it.start(http2Connection) }

    requests.take(20).forEach { it.answerQuickly() }
    assertLimit(16)
    requests.drop(20).take(20).forEach { it.answer(waited = 100, read = 400) }
    assertLimit(5)
    requests[40].answerQuickly()
    assertLimit(6)
  }

  @Test
  fun newBurstStartsWithAtMostTenRequests() {
    answerOnKnownConnection()
    val lastBurst = enqueue(20)
    lastBurst.forEach { it.start(http2Connection) }
    lastBurst.forEach { it.answerQuickly() }

    enqueue(40).take(12).forEach { it.start(http2Connection) }

    assertLimit(10)
  }

  @Test
  fun timeoutsAndLateAbortsCountAsSlowAnswers() {
    val requests = startOnKnownConnection()

    requests[0].onFailure(InterruptedIOException("timeout"))
    assertLimit(9)
    now += 1_000
    requests[1].onFailure(IOException("Canceled"))
    assertLimit(9)
    now += 1
    requests[2].onFailure(IOException("Canceled"))
    assertLimit(8)
    enqueue(1).single().onFailure(IOException("Canceled")) // It has never been sent
    assertLimit(8)
  }

  @Test
  fun onlyFiveRequestsRunOutsideOfTheKnownConnection() {
    answerOnKnownConnection()
    val requests = enqueue(40)
    assertLimit(5) // None of them has a connection yet
    requests.take(3).forEach { it.start(http2Connection) }
    assertLimit(8)

    val newConnection = createConnection(Protocol.HTTP_2)
    requests.drop(3).take(5).forEach { it.start(newConnection) }
    assertLimit(8)
    requests.take(3).forEach { it.start(newConnection) } // Repeated after the connection broke
    assertLimit(5)
  }

  @Test
  fun closedConnectionIsForgotten() {
    answerOnKnownConnection()
    http2Connection.socket().close() // The next one can be on a slower network
    val newConnection = createConnection(Protocol.HTTP_2)
    val requests = enqueue(40)
    requests.take(5).forEach { it.start(newConnection) }

    requests[0].answer(waited = 100, read = 400)

    assertLimit(5)
  }

  @Test
  fun http1BringsTheDefaultLimitBack() {
    val requests = startOnKnownConnection()

    requests[0].start(http1Connection) // Redirected

    assertLimit(5)
    requests[1].answerQuickly()
    assertLimit(6)
  }

  @Test
  fun largeUploadsBringTheDefaultLimitBack() {
    startOnKnownConnection()

    enqueue(1, uploadBytes = 65_537).single().start(http2Connection)

    assertLimit(5)
  }

  @Test
  fun smallUploadsAndAnswersFromTheCacheDoNotChangeTheLimit() {
    startOnKnownConnection()

    enqueue(1, uploadBytes = 65_536).single().start(http2Connection)
    enqueue(1).single().answerQuickly() // Without a connection

    assertLimit(10)
  }

  @Test
  fun hostWithTheLowestLimitDecidesWhileItHasWaitingRequests() {
    startOnKnownConnection()

    val http1Requests = enqueue(6, host = "old.test")
    http1Requests.take(5).forEach { it.start(http1Connection) }
    assertLimit(5)

    http1Requests[0].answerQuickly()
    assertLimit(10)
  }

  private fun assertLimit(limit: Int) {
    assertThat(dispatcher.maxRequestsPerHost).isEqualTo(limit)
  }

  /** Enqueues 40 requests and starts as many as a new burst may have. */
  private fun startOnKnownConnection(): List<Http2RequestLimiter.TrackedRequest> {
    answerOnKnownConnection()
    val running = enqueue(40).take(10)
    running.forEach { it.start(http2Connection) }
    assertLimit(10)
    return running
  }

  private fun answerOnKnownConnection() {
    val request = enqueue(1).single()
    request.start(http2Connection)
    request.answerQuickly()
  }

  private fun enqueue(
      count: Int,
      host: String = "api.test",
      uploadBytes: Long? = null,
  ): List<Http2RequestLimiter.TrackedRequest> {
    val request = Request.Builder().url("https://$host/")
    if (uploadBytes != null) {
      request.post(UploadBody(uploadBytes))
    }
    return List(count) { limiter.TrackedRequest().apply { onEnqueue(request.build()) } }
  }

  private fun Http2RequestLimiter.TrackedRequest.start(connection: Connection) {
    val request = Request.Builder().url("https://api.test/").build()
    val response = createResponse(waited = 0, read = 0)
    intercept(
        mock {
          on { request() } doReturn request
          on { connection() } doReturn connection
          on { proceed(any()) } doReturn response
        },
    )
  }

  private fun Http2RequestLimiter.TrackedRequest.answerQuickly() {
    answer(waited = 500, read = 10)
  }

  private fun Http2RequestLimiter.TrackedRequest.answer(waited: Long, read: Long) {
    onResponse(createResponse(waited, read))
  }

  private fun createResponse(waited: Long, read: Long): Response =
      Response.Builder()
          .request(Request.Builder().url("https://api.test/").build())
          .protocol(Protocol.HTTP_2)
          .code(200)
          .message("")
          .sentRequestAtMillis(now - read - waited)
          .receivedResponseAtMillis(now - read)
          .build()

  private fun createConnection(protocol: Protocol): Connection {
    val socket = Socket()
    return mock {
      on { protocol() } doReturn protocol
      on { socket() } doReturn socket
    }
  }

  private class UploadBody(private val bytes: Long) : RequestBody() {
    override fun contentType(): MediaType? = null

    override fun contentLength(): Long = bytes

    override fun writeTo(sink: BufferedSink) = Unit
  }
}
