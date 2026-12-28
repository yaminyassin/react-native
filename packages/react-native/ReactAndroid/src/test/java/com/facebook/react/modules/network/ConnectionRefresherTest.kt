/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION_ERROR") // Conflicting okhttp versions

package com.facebook.react.modules.network

import com.facebook.react.modules.network.ConnectionRefresher.StartedRequest
import java.io.IOException
import java.net.InetAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.time.Duration
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.mock
import org.mockito.kotlin.verify
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowSystemClock

@RunWith(RobolectricTestRunner::class)
class ConnectionRefresherTest {
  private val client = OkHttpClient()

  @Test
  fun keepsTheConnectionsOfAHostThatAnswers() {
    repeat(3) {
      val request = start()
      assertThat(request.client).isSameAs(client)
      passTime(4_999)
      request.end(hasAnswer = true)
      passTime(60_000)
    }
  }

  @Test
  fun refreshesTheConnectionsWhileARequestWaitsForItsAnswer() {
    answer()
    val silentRequest = start()
    passTime(4_999)
    assertThat(start().sharesConnectionsWith(silentRequest)).isTrue()

    passTime(1)
    val nextRequest = start()
    assertThat(nextRequest.sharesConnectionsWith(silentRequest)).isFalse()
    assertThat(start().sharesConnectionsWith(nextRequest)).isTrue()
  }

  @Test
  fun refreshesTheConnectionsAfterARequestHasFailedWithoutAnAnswer() {
    answer()
    val silentRequest = start()
    passTime(5_000)
    silentRequest.end(hasAnswer = false)

    assertThat(start().sharesConnectionsWith(silentRequest)).isFalse()
  }

  @Test
  fun keepsTheConnectionsWhenARequestFailsEarly() {
    answer()
    val canceledRequest = start()
    passTime(4_999)
    canceledRequest.end(hasAnswer = false)
    passTime(60_000)

    assertThat(start().sharesConnectionsWith(canceledRequest)).isTrue()
  }

  @Test
  fun waitsLongerForTheFirstAnswerOfAHost() {
    val firstRequest = start()
    passTime(39_999)
    assertThat(start().sharesConnectionsWith(firstRequest)).isTrue()

    passTime(1)
    assertThat(start().sharesConnectionsWith(firstRequest)).isFalse()
  }

  @Test
  fun addsUpTheWaitingTimesOfFailedRequests() {
    answer()
    val requests =
        List(3) {
          val request = start()
          passTime(2_000)
          request.end(hasAnswer = false)
          passTime(60_000)
          request
        }

    assertThat(requests[2].sharesConnectionsWith(requests[0])).isTrue()
    assertThat(start().sharesConnectionsWith(requests[0])).isFalse()
  }

  @Test
  fun waitsLongerForTheFirstAnswerOverANewConnection() {
    answer()
    start()
    passTime(5_000)
    val firstRequest = start()
    passTime(39_999)
    assertThat(start().sharesConnectionsWith(firstRequest)).isTrue()

    passTime(1)
    assertThat(start().sharesConnectionsWith(firstRequest)).isFalse()
  }

  @Test
  fun keepsTheConnectionsWhenOtherRequestsAreAnswered() {
    val slowRequest = start()
    repeat(5) {
      passTime(3_000)
      val request = start()
      assertThat(request.sharesConnectionsWith(slowRequest)).isTrue()
      request.end(hasAnswer = true)
    }

    passTime(5_000)
    assertThat(start().sharesConnectionsWith(slowRequest)).isFalse()
  }

  @Test
  fun refreshesTheConnectionsWhenOtherRequestsEndWithoutAnAnswer() {
    answer()
    val silentRequest = start()
    passTime(4_000)
    start().end(hasAnswer = false)
    passTime(1_000)

    assertThat(start().sharesConnectionsWith(silentRequest)).isFalse()
  }

  @Test
  fun keepsTheNewConnectionsWhileOnlyOldRequestsWait() {
    answer()
    val silentRequest = start()
    passTime(5_000)
    val nextRequest = start()
    nextRequest.end(hasAnswer = true)
    passTime(60_000)

    assertThat(start().sharesConnectionsWith(nextRequest)).isTrue()
    assertThat(nextRequest.sharesConnectionsWith(silentRequest)).isFalse()
  }

  @Test
  fun refreshesOnlyTheSilentHost() {
    answer()
    start()
    passTime(5_000)

    assertThat(start().client).isNotSameAs(client)
    assertThat(start("https://example.com:8443/").client).isSameAs(client)
    assertThat(start("https://www.example.com/").client).isSameAs(client)
  }

  @Test
  fun refreshesTheConnectionsForEveryClientThatUsesThem() {
    answer()
    val silentRequest = start()
    passTime(5_000)

    val otherClient = client.newBuilder().build()
    val nextRequest = start(client = otherClient)
    assertThat(nextRequest.sharesConnectionsWith(silentRequest)).isFalse()
    assertThat(start().sharesConnectionsWith(nextRequest)).isTrue()
  }

  @Test
  fun keepsTheConnectionsOfAClientWithItsOwnOnes() {
    val otherClient = OkHttpClient()
    answer()
    start(client = otherClient).end(hasAnswer = true)
    start()
    val otherRequest = start(client = otherClient)
    passTime(4_000)
    otherRequest.end(hasAnswer = true)
    passTime(1_000)

    assertThat(start().client).isNotSameAs(client)
    assertThat(start(client = otherClient).client).isSameAs(otherClient)
  }

  @Test
  fun givesASlowHostMoreTime() {
    for (maxSilenceMs in listOf(5_000L, 10_000L, 20_000L, 40_000L, 40_000L)) {
      answer()
      val slowRequest = start()
      passTime(maxSilenceMs - 1)
      assertThat(start().sharesConnectionsWith(slowRequest)).isTrue()
      passTime(1)
      assertThat(start().sharesConnectionsWith(slowRequest)).isFalse()
      slowRequest.end(hasAnswer = true)
    }
  }

  @Test
  fun givesAHostMoreTimeOnlyOnceAfterAnOutage() {
    answer()
    val silentRequests = List(10) { start() }
    passTime(5_000)
    answer()
    silentRequests.forEach { it.end(hasAnswer = true) }

    val nextRequest = start()
    passTime(10_000)
    assertThat(start().sharesConnectionsWith(nextRequest)).isFalse()
  }

  @Test
  fun givesAHostNoMoreTimeWhenTheOldRequestsFail() {
    answer()
    val silentRequest = start()
    passTime(5_000)
    answer()
    silentRequest.end(hasAnswer = false)

    val nextRequest = start()
    passTime(5_000)
    assertThat(start().sharesConnectionsWith(nextRequest)).isFalse()
  }

  @Test
  fun remembersASilentHostWhileTheAppUsesManyOthers() {
    answer()
    val silentRequest = start()
    passTime(5_000)
    answer()

    repeat(500) { start("https://host$it.example.com/").end(hasAnswer = true) }

    assertThat(start().sharesConnectionsWith(silentRequest)).isFalse()
  }

  @Test
  fun keepsTheProxyAuthenticatorOfTheApp() {
    val proxyAuthenticator = mock<Authenticator>()
    val client = client.newBuilder().proxyAuthenticator(proxyAuthenticator).build()
    answer()
    start()
    passTime(5_000)

    val response = mock<Response>()
    start(client = client).client.proxyAuthenticator().authenticate(null, response)

    verify(proxyAuthenticator).authenticate(null, response)
  }

  @Test
  fun runsNewRequestsWhileSilentOnesTakeAllPlacesOfTheHost() {
    val url = startServer()
    val answers = LinkedBlockingQueue<String>()
    enqueue(client, url, answers)
    assertThat(answers.poll(10, TimeUnit.SECONDS)).isEqualTo("ok")

    repeat(client.dispatcher().maxRequestsPerHost + 1) { enqueue(client, "$url/silent", answers) }
    passTime(5_000)
    enqueue(client, url, answers)

    assertThat(answers.poll(10, TimeUnit.SECONDS)).isEqualTo("ok")
  }

  @Test
  fun givesRequestsNewPlacesOnlyAfterAnAnswer() {
    val url = startServer()
    enqueue(client, "$url/silent")
    passTime(40_000)
    assertThat(start(url).client.dispatcher()).isSameAs(client.dispatcher())

    start(url).end(hasAnswer = true)
    passTime(5_000)
    val nextRequest = start(url)
    assertThat(nextRequest.client.dispatcher()).isNotSameAs(client.dispatcher())

    passTime(40_000)
    val lastRequest = start(url)
    assertThat(lastRequest.sharesConnectionsWith(nextRequest)).isFalse()
    assertThat(lastRequest.client.dispatcher()).isSameAs(nextRequest.client.dispatcher())
  }

  @Test
  fun givesRequestsNewPlacesOnlyWhileSilentOnesAreRunning() {
    val url = startServer()
    val answers = LinkedBlockingQueue<String>()
    start(url).end(hasAnswer = true)
    enqueue(client, "$url/silent", answers)
    enqueue(client, "${url.replace("127.0.0.1", "localhost")}/silent")
    passTime(5_000)
    assertThat(start(url).client.dispatcher()).isNotSameAs(client.dispatcher())
    assertThat(start(url).client.dispatcher()).isNotSameAs(client.dispatcher())

    client.dispatcher().runningCalls().first { it.request().url().host() == "127.0.0.1" }.cancel()
    assertThat(answers.poll(10, TimeUnit.SECONDS)).contains("failed")
    while (client.dispatcher().runningCallsCount() > 1) {
      Thread.sleep(1)
    }

    assertThat(start(url).client.dispatcher()).isSameAs(client.dispatcher())
  }

  @Test
  fun limitsThePlacesForAHostThatAnswersOnlySomeRequests() {
    val url = startServer()
    val dispatchers =
        List(6) {
          start(url).end(hasAnswer = true)
          enqueue(client, "$url/silent")
          passTime(5_000)
          start(url).client.dispatcher()
        }

    assertThat(dispatchers.distinct()).hasSize(3).doesNotContain(client.dispatcher())

    val otherHost = url.replace("127.0.0.1", "localhost")
    start(otherHost).end(hasAnswer = true)
    enqueue(client, "$otherHost/silent")
    passTime(5_000)
    assertThat(start(otherHost).client.dispatcher()).isNotIn(dispatchers + client.dispatcher())
  }

  @Test
  fun keepsTheLimitsOfTheApp() {
    val dispatcher = Dispatcher()
    dispatcher.maxRequests = 3
    dispatcher.maxRequestsPerHost = 2
    val client = client.newBuilder().dispatcher(dispatcher).build()
    val url = startServer()
    start(url, client).end(hasAnswer = true)
    enqueue(client, "$url/silent")
    passTime(5_000)

    val newDispatcher = start(url, client).client.dispatcher()

    assertThat(newDispatcher).isNotSameAs(dispatcher)
    assertThat(newDispatcher.maxRequests).isEqualTo(3)
    assertThat(newDispatcher.maxRequestsPerHost).isEqualTo(2)
    assertThat(newDispatcher.executorService()).isSameAs(dispatcher.executorService())
  }

  @Test
  fun cancelsARequestThatUsesANewConnection() {
    val url = startServer()
    val answers = LinkedBlockingQueue<String>()
    enqueue(client, url, answers)
    assertThat(answers.poll(10, TimeUnit.SECONDS)).isEqualTo("ok")
    enqueue(client, "$url/silent")
    passTime(5_000)
    val maxRequests = client.dispatcher().maxRequestsPerHost
    repeat(maxRequests) { enqueue(client, "$url/silent", answers, tag = "running $it") }
    enqueue(client, "$url/silent", answers, tag = "queued")

    ConnectionRefresher.cancelTag(client, "queued")
    ConnectionRefresher.cancelTag(client, "running 1")

    assertThat(answers.poll(10, TimeUnit.SECONDS)).startsWith("running 1 failed")
    assertThat(answers.poll(10, TimeUnit.SECONDS)).startsWith("queued failed")
    assertThat(answers.poll(200, TimeUnit.MILLISECONDS)).isNull()
  }

  @Test
  fun opensANewConnectionInsteadOfUsingSilentOnes() {
    assertOpensANewConnection(client)
  }

  @Test
  fun opensANewConnectionWhenTheAppHasItsOwnProxySetting() {
    assertOpensANewConnection(client.newBuilder().proxy(Proxy.NO_PROXY).build())
  }

  private fun start(
      url: String = "https://example.com/",
      client: OkHttpClient = this.client,
  ): StartedRequest = ConnectionRefresher.start(client, Request.Builder().url(url).build())

  private fun answer() {
    start().end(hasAnswer = true)
  }

  private fun assertOpensANewConnection(client: OkHttpClient) {
    val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val connectionCount = 2
    val areOpen = CyclicBarrier(connectionCount)
    thread(isDaemon = true) {
      repeat(connectionCount) { server.accept().answerOnce(areOpen) }
      server.accept().answerOnce()
    }
    val url = "http://127.0.0.1:${server.localPort}/"
    val answers = LinkedBlockingQueue<String>()
    repeat(connectionCount) { enqueue(client, url, answers) }
    repeat(connectionCount) { assertThat(answers.poll(10, TimeUnit.SECONDS)).isEqualTo("ok") }

    enqueue(client, url, answers)
    assertThat(answers.poll(200, TimeUnit.MILLISECONDS)).isNull()
    passTime(5_000)
    enqueue(client, url, answers)

    assertThat(answers.poll(10, TimeUnit.SECONDS)).isEqualTo("ok")
    server.close()
  }

  private fun enqueue(
      client: OkHttpClient,
      url: String,
      answers: LinkedBlockingQueue<String> = LinkedBlockingQueue(),
      tag: String = url,
  ) {
    ConnectionRefresher.newCall(client, Request.Builder().url(url).tag(tag).build())
        .enqueue(
            object : Callback {
              override fun onResponse(call: Call, response: Response) {
                answers.add(checkNotNull(response.body()).string())
              }

              override fun onFailure(call: Call, e: IOException) {
                answers.add("$tag failed: $e")
              }
            }
        )
  }

  /** Requests share connections if the addresses of their hosts are equal for OkHttp. */
  private fun StartedRequest.sharesConnectionsWith(other: StartedRequest): Boolean =
      client.proxyAuthenticator() == other.client.proxyAuthenticator()

  private fun passTime(milliseconds: Long) {
    ShadowSystemClock.advanceBy(Duration.ofMillis(milliseconds))
  }

  private fun startServer(): String {
    val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    thread(isDaemon = true) {
      while (true) {
        server.accept().answerOnce()
      }
    }
    return "http://127.0.0.1:${server.localPort}"
  }

  /**
   * Answers only the first request, and not if it is for "/silent". The connection stays open until
   * the client closes it.
   */
  private fun Socket.answerOnce(isReady: CyclicBarrier? = null) {
    thread(isDaemon = true) {
      val lines = getInputStream().bufferedReader().lineSequence().iterator()
      if (!lines.hasNext()) {
        return@thread
      }
      val isSilent = lines.next().contains("/silent")
      while (lines.next().isNotEmpty()) {}
      isReady?.await()
      if (!isSilent) {
        getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".toByteArray())
      }
      lines.forEachRemaining {}
      close()
    }
  }
}
