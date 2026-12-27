/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

@file:Suppress("DEPRECATION_ERROR") // Conflicting okhttp versions

package com.facebook.react.modules.network

import com.facebook.react.modules.network.AddressFallback.FallbackSocket
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ProtocolException
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketAddress
import java.net.SocketException
import java.security.KeyStore
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ServerSocketFactory
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlin.concurrent.thread
import okhttp3.Call
import okhttp3.CertificatePinner
import okhttp3.Dns
import okhttp3.EventListener
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.After
import org.junit.Assume.assumeFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import org.mockito.kotlin.mock

/** The addresses that do not answer are never connected to: [TestSocket] waits in their place. */
class AddressFallbackTest {
  @get:Rule val timeout: Timeout = Timeout.seconds(30)

  private val server = TestServer(certificate)
  private val attempts = CopyOnWriteArrayList<InetAddress>()

  /** Replaces the connection to an address. */
  private val behaviors = mutableMapOf<InetAddress, (TestSocket) -> Unit>()

  @After
  fun tearDown() {
    server.close()
  }

  @Test
  fun continuesWithAnAddressThatAnswersWhenTheFirstOneDoesNot() {
    behaviors[IPV6] = TestSocket::waitUntilClosed

    assertThat(get(IPV6, LOOPBACK)).isEqualTo("ok")
    assertThat(attempts).containsExactly(IPV6, LOOPBACK)
  }

  @Test
  fun waitsOnlyOnceWhenManyAddressesDoNotAnswer() {
    val silentAddresses = (1..20).map { address("2001:db8::$it") }
    silentAddresses.forEach { behaviors[it] = TestSocket::waitUntilClosed }

    val start = System.nanoTime()
    assertThat(get(*silentAddresses.toTypedArray(), LOOPBACK)).isEqualTo("ok")

    // With a delay for each of them it would take at least 5 seconds.
    assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)).isLessThan(4_000)
  }

  @Test
  fun waitsForASlowAddressWhenNoOtherAddressAnswers() {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }
    val closedPort = ServerSocket(0).use { it.localPort }

    assertThat(get(IPV6, LOOPBACK, port = closedPort)).isEqualTo("ok")
  }

  @Test
  fun waitsForASlowAddressWhenTheOtherOneClosesConnections() {
    val otherServer = ServerSocket(0, 50, LOOPBACK)
    thread(isDaemon = true) {
      try {
        while (true) {
          otherServer.accept().close()
        }
      } catch (_: IOException) {}
    }

    otherServer.use { assertWaitsForASlowAddress(it.localPort) }
  }

  @Test
  fun waitsForASlowAddressWhenTheOtherOneBelongsToAnotherHost() {
    assumeFalse("OkHttp 5 fails with the other address", hasFastFallback)

    TestServer(certificateOfAnotherHost).use { assertWaitsForASlowAddress(it.port) }
  }

  @Test
  fun waitsForASlowAddressWhenTheAppDoesNotAcceptTheCertificateOfTheOtherOne() {
    assumeFalse("OkHttp 5 fails with the other address", hasFastFallback)
    val pin = CertificatePinner.pin(certificate.getCertificate(ALIAS))
    val client =
        OkHttpClient.Builder()
            .certificatePinner(CertificatePinner.Builder().add(HOST, pin).build())
            .build()

    TestServer(otherCertificate).use { assertWaitsForASlowAddress(it.port, client) }
  }

  @Test
  fun goesBackToTheFirstAddressWhenTheOtherOneDoesNotAnswerTheRequest() {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }
    val requestCount = AtomicInteger()
    val hangUp = {
      requestCount.incrementAndGet()
      null
    }

    TestServer(certificate, getResponse = hangUp).use {
      assertThat(get(IPV6, LOOPBACK, port = it.port)).isEqualTo("ok")
    }

    assertThat(requestCount.get()).isEqualTo(1)
    if (!hasFastFallback) {
      assertThat(attempts).containsExactly(IPV6, LOOPBACK, IPV6)
    }
  }

  @Test
  fun sendsARequestOnlyOnceWhenItHasNotGivenUpAnAddress() {
    val requestCount = AtomicInteger()
    val hangUp = {
      requestCount.incrementAndGet()
      null
    }

    TestServer(certificate, getResponse = hangUp).use {
      assertThatThrownBy { get(LOOPBACK, port = it.port) }.isInstanceOf(IOException::class.java)
    }

    assertThat(requestCount.get()).isEqualTo(1)
  }

  @Test
  fun goesBackWithAHeadRequest() {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }

    TestServer(certificate) { null }.use { get(IPV6, LOOPBACK, port = it.port, method = "HEAD") }

    assertThat(server.connectionCount.get()).isEqualTo(1)
  }

  @Test
  fun doesNotSendAPostRequestToTwoServers() {
    assumeFalse("OkHttp 5 sends it to both by itself", hasFastFallback)

    TestServer(certificate) { null }.use { assertDoesNotGoBack(it.port, method = "POST") }
  }

  @Test
  fun doesNotSendAPostRequestToTwoServersWhenAnInterceptorMakesAnotherRequest() {
    assumeFalse("OkHttp 5 sends it to both by itself", hasFastFallback)
    val serverOfInterceptor = TestServer(certificate)
    val client =
        OkHttpClient.Builder()
            .addNetworkInterceptor { chain ->
              get(LOOPBACK, port = serverOfInterceptor.port)
              chain.proceed(chain.request())
            }
            .build()

    serverOfInterceptor.use {
      TestServer(certificate) { null }.use { assertDoesNotGoBack(it.port, client, "POST") }
    }

    assertThat(serverOfInterceptor.connectionCount.get()).isEqualTo(1)
  }

  @Test
  fun goesBackWhenTheRequestOfAnInterceptorHasGoneBackBefore() {
    assumeFalse("OkHttp 5 goes back to the first address by itself", hasFastFallback)
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }
    val otherServer = TestServer(certificate) { null }
    var hasMadeRequest = false
    val client =
        OkHttpClient.Builder()
            .addNetworkInterceptor { chain ->
              if (!hasMadeRequest) {
                hasMadeRequest = true
                assertThat(get(IPV6, LOOPBACK, port = otherServer.port)).isEqualTo("ok")
              }
              chain.proceed(chain.request())
            }
            .build()

    otherServer.use {
      assertThat(get(IPV6, LOOPBACK, port = it.port, client = client)).isEqualTo("ok")
    }

    val attemptsOfInterceptor = listOf(IPV6, LOOPBACK, IPV6)
    assertThat(attempts).isEqualTo(listOf(IPV6, LOOPBACK) + attemptsOfInterceptor + IPV6)
  }

  @Test
  fun goesBackWithAPostRequestThatWasNotSent() {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }
    val client = OkHttpClient.Builder().readTimeout(500, TimeUnit.MILLISECONDS).build()

    // The server answers when its certificate is checked, but not when the request connects.
    TestServer(certificate, maxConnections = 1).use {
      assertThat(get(IPV6, LOOPBACK, port = it.port, client = client, method = "POST"))
          .isEqualTo("ok")
    }

    if (!hasFastFallback) {
      assertThat(attempts).containsExactly(IPV6, LOOPBACK, IPV6)
    }
  }

  @Test
  fun doesNotGoBackAfterATimeout() {
    assumeFalse("OkHttp 5 cannot be tested with a timeout that is so short", hasFastFallback)
    val client = OkHttpClient.Builder().readTimeout(500, TimeUnit.MILLISECONDS).build()
    val closed = CountDownLatch(1)
    val waitUntilClosed = {
      closed.await()
      null
    }

    TestServer(certificate, getResponse = waitUntilClosed).use {
      assertDoesNotGoBack(it.port, client)
    }
    closed.countDown()
  }

  @Test
  fun doesNotGoBackAfterARedirect() {
    assumeFalse("OkHttp 5 goes back to the first address by itself", hasFastFallback)
    val responses =
        LinkedBlockingQueue(
            listOf("HTTP/1.1 302 Found\r\nLocation: /\r\nContent-Length: 0\r\n\r\n")
        )

    TestServer(certificate, getResponse = responses::poll).use { assertDoesNotGoBack(it.port) }

    assertThat(responses).isEmpty()
  }

  @Test
  fun doesNotConnectToOtherAddressesWithoutTls() {
    TestServer(certificate = null).use {
      behaviors[IPV6] = { socket -> socket.connectToServerAfter(1_000, it.port) }

      assertThat(get(IPV6, LOOPBACK, port = it.port, scheme = "http")).isEqualTo("ok")
      if (!hasFastFallback) {
        assertThat(it.connectionCount.get()).isEqualTo(1)
      }
    }
  }

  @Test
  fun doesNotGiveUpTheLastAddressForOneThatFailedBefore() {
    behaviors[LOOPBACK] = { throw ConnectException("Refused only once") }
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }

    assertThat(get(LOOPBACK, IPV6)).isEqualTo("ok")
    assertThat(attempts).containsExactlyInAnyOrder(LOOPBACK, IPV6)
  }

  @Test
  fun doesNotConnectToOtherAddressesWhenTheFirstOneAnswers() {
    assertThat(get(LOOPBACK, LOOPBACK)).isEqualTo("ok")

    Thread.sleep(500)
    assertThat(server.connectionCount.get()).isEqualTo(1)
  }

  @Test
  fun findsAnAddressThatAnswersOnlyLater() {
    assumeFalse("OkHttp 5 connects to each address once", hasFastFallback)
    behaviors[IPV6] = TestSocket::waitUntilClosed
    server.close()
    thread {
      Thread.sleep(800)
      server.open()
    }

    assertThat(get(IPV6, LOOPBACK)).isEqualTo("ok")
  }

  @Test
  fun waitsForTheFirstAddressWhenTheAppHasItsOwnEventListener() {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }
    val events = CopyOnWriteArrayList<String>()
    val client =
        OkHttpClient.Builder()
            .eventListener(
                object : EventListener() {
                  override fun callStart(call: Call) {
                    events += "callStart"
                  }

                  override fun callEnd(call: Call) {
                    events += "callEnd"
                  }
                }
            )
            .build()

    assertThat(get(IPV6, LOOPBACK, client = client)).isEqualTo("ok")
    assertThat(events).containsExactly("callStart", "callEnd")
    if (!hasFastFallback) {
      assertThat(attempts).containsExactly(IPV6)
    }
  }

  @Test
  fun forgetsTheAddressesOfACallThatHasConnected() {
    behaviors[IPV6] = { it.connectToServerAfter(0) }
    assertThat(get(IPV6, SLOW_IPV6, LOOPBACK)).isEqualTo("ok")

    assertConnectsToASlowAddressWithoutFallback()
  }

  @Test
  fun forgetsTheAddressesOfAFailedCall() {
    assumeFalse("OkHttp 5 also tries the other addresses", hasFastFallback)
    behaviors[IPV6] = { throw ProtocolException("OkHttp does not retry after this") }
    assertThatThrownBy { get(IPV6, SLOW_IPV6, LOOPBACK) }
        .isInstanceOf(ProtocolException::class.java)

    assertConnectsToASlowAddressWithoutFallback()
  }

  @Test
  fun keepsAClientThatMustNotRetry() {
    val client = OkHttpClient.Builder().retryOnConnectionFailure(false).build()

    assertThat(AddressFallback.install(client)).isSameAs(client)
  }

  @Test
  fun keepsAClientWithItsOwnSockets() {
    val client = OkHttpClient.Builder().socketFactory(mock()).build()

    assertThat(AddressFallback.install(client)).isSameAs(client)
  }

  @Test
  fun reusesConnectionsWhenItIsInstalledForEveryCall() {
    val client = OkHttpClient()

    assertThat(get(LOOPBACK, client = client)).isEqualTo("ok")
    assertThat(get(LOOPBACK, client = client)).isEqualTo("ok")

    assertThat(server.connectionCount.get()).isEqualTo(1)
  }

  @Test
  fun stopsWaitingWhenTheCallIsCanceled() {
    behaviors[IPV6] = TestSocket::waitUntilClosed
    val closedPort = ServerSocket(0).use { it.localPort }
    val call = newCall(IPV6, LOOPBACK, port = closedPort)
    thread {
      Thread.sleep(500)
      call.cancel()
    }

    assertThatThrownBy { call.execute() }.isInstanceOf(IOException::class.java)
    assertThat(call.isCanceled()).isTrue()
  }

  private fun assertWaitsForASlowAddress(
      portOfOtherAddress: Int,
      client: OkHttpClient = OkHttpClient(),
  ) {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }

    assertThat(get(IPV6, LOOPBACK, port = portOfOtherAddress, client = client)).isEqualTo("ok")
    if (!hasFastFallback) {
      assertThat(attempts).containsExactly(IPV6)
    }
  }

  private fun assertDoesNotGoBack(
      portOfOtherAddress: Int,
      client: OkHttpClient = OkHttpClient(),
      method: String = "GET",
  ) {
    behaviors[IPV6] = { it.connectToServerAfter(1_000) }

    assertThatThrownBy {
          get(IPV6, LOOPBACK, port = portOfOtherAddress, client = client, method = method)
        }
        .isInstanceOf(IOException::class.java)
    assertThat(server.connectionCount.get()).isEqualTo(0)
  }

  /** Calls that have an event listener of the app do not know which addresses their host has. */
  private fun assertConnectsToASlowAddressWithoutFallback() {
    behaviors[SLOW_IPV6] = { it.connectToServerAfter(1_000) }
    val client = OkHttpClient.Builder().eventListener(object : EventListener() {}).build()

    assertThat(get(SLOW_IPV6, client = client)).isEqualTo("ok")
  }

  private fun get(
      vararg addresses: InetAddress,
      port: Int = server.port,
      client: OkHttpClient = OkHttpClient(),
      scheme: String = "https",
      method: String = "GET",
  ): String =
      newCall(*addresses, port = port, client = client, scheme = scheme, method = method)
          .execute()
          .use { checkNotNull(it.body()).string() }

  private fun newCall(
      vararg addresses: InetAddress,
      port: Int,
      client: OkHttpClient = OkHttpClient(),
      scheme: String = "https",
      method: String = "GET",
  ): Call {
    val testClient =
        client
            .newBuilder()
            .dns(TestDns(addresses.toList()))
            .sslSocketFactory(sslSocketFactory, trustManager)
            .build()
    val body = if (method == "POST") TestBody() else null
    return AddressFallback.install(testClient) { TestSocket() }
        .newCall(Request.Builder().url("$scheme://$HOST:$port/").method(method, body).build())
  }

  private data class TestDns(private val addresses: List<InetAddress>) : Dns {
    override fun lookup(hostname: String): List<InetAddress> = addresses
  }

  private class TestBody : RequestBody() {
    override fun contentType(): MediaType? = null

    override fun contentLength(): Long = 4

    override fun writeTo(sink: BufferedSink) {
      sink.writeUtf8("body")
    }
  }

  private inner class TestSocket : FallbackSocket() {
    private val closed = CountDownLatch(1)

    override fun connectDirectly(endpoint: SocketAddress, timeout: Int) {
      val address = (endpoint as InetSocketAddress).address
      attempts += address
      val behavior = behaviors[address]
      if (behavior != null) behavior(this) else super.connectDirectly(endpoint, timeout)
    }

    override fun close() {
      closed.countDown()
      super.close()
    }

    fun waitUntilClosed() {
      closed.await()
      throw SocketException("Socket closed")
    }

    fun connectToServerAfter(delayMs: Long, port: Int = server.port) {
      if (closed.await(delayMs, TimeUnit.MILLISECONDS)) {
        throw SocketException("Socket closed")
      }
      super.connectDirectly(InetSocketAddress(LOOPBACK, port), 0)
    }
  }

  /**
   * Answers every request with "ok" or another response, over TLS if it has a certificate. Closes
   * the connection if the response is null. Stays silent once it has [maxConnections].
   */
  private class TestServer(
      certificate: KeyStore?,
      private val maxConnections: Int = Int.MAX_VALUE,
      private val getResponse: () -> String? = { "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok" },
  ) : Closeable {
    val connectionCount = AtomicInteger()
    val port: Int
    private val socketFactory =
        if (certificate != null) createSslContext(certificate).serverSocketFactory
        else ServerSocketFactory.getDefault()
    private var serverSocket = socketFactory.createServerSocket(0, 50, LOOPBACK)
    private val silentSockets = CopyOnWriteArrayList<Socket>()

    init {
      port = serverSocket.localPort
      acceptConnections()
    }

    fun open() {
      serverSocket = socketFactory.createServerSocket(port, 50, LOOPBACK)
      acceptConnections()
    }

    override fun close() {
      serverSocket.close()
      silentSockets.forEach(Socket::close)
    }

    private fun acceptConnections() {
      val serverSocket = serverSocket
      thread(isDaemon = true) {
        while (true) {
          val socket =
              try {
                serverSocket.accept()
              } catch (_: IOException) {
                break
              }
          if (connectionCount.incrementAndGet() <= maxConnections) {
            thread(isDaemon = true) { answer(socket) }
          } else {
            silentSockets += socket
          }
        }
      }
    }

    private fun answer(socket: Socket) {
      try {
        socket.use {
          // An empty line ends each request.
          it.getInputStream().bufferedReader().lineSequence().filter(String::isEmpty).forEach { _ ->
            val response = getResponse() ?: return
            it.getOutputStream().write(response.toByteArray())
          }
        }
      } catch (_: IOException) {} // Not every connection is used.
    }
  }

  private companion object {
    const val HOST = "example.com"
    const val ALIAS = "test"
    const val PASSWORD = "password"
    val LOOPBACK: InetAddress = address("127.0.0.1")
    val IPV6: InetAddress = address("2001:db8::1")
    val SLOW_IPV6: InetAddress = address("2001:db8::2")

    /** OkHttp 5 tries several addresses at the same time by itself. */
    val hasFastFallback: Boolean =
        OkHttpClient.Builder::class.java.methods.any { it.name == "fastFallback" }

    val certificate = createCertificate(HOST)
    val otherCertificate = createCertificate(HOST)
    val certificateOfAnotherHost = createCertificate("example.org")

    /** Trusts all of these certificates. */
    val trustManager = createTrustManager(certificate, otherCertificate, certificateOfAnotherHost)
    val sslSocketFactory = createSslContext(null).socketFactory

    fun address(literal: String): InetAddress = InetAddress.getByName(literal)

    /** The JDK can only create certificates with its keytool. */
    fun createCertificate(host: String): KeyStore {
      val file = File.createTempFile("certificate", null)
      file.delete()
      val keytool = File(System.getProperty("java.home"), "bin/keytool").path
      val options =
          "-genkeypair -keyalg EC -alias $ALIAS -dname CN=$host -ext SAN=dns:$host " +
              "-storetype PKCS12 -storepass $PASSWORD -keystore"
      ProcessBuilder(listOf(keytool) + options.split(" ") + file.path).inheritIO().start().waitFor()
      return KeyStore.getInstance("PKCS12").apply {
        file.inputStream().use { load(it, PASSWORD.toCharArray()) }
        file.delete()
      }
    }

    fun createTrustManager(vararg certificates: KeyStore): X509TrustManager {
      val keyStore = KeyStore.getInstance("PKCS12")
      keyStore.load(null)
      certificates.forEachIndexed { index, certificate ->
        keyStore.setCertificateEntry("$index", certificate.getCertificate(ALIAS))
      }
      val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
      factory.init(keyStore)
      return factory.trustManagers.first() as X509TrustManager
    }

    fun createSslContext(certificate: KeyStore?): SSLContext {
      val factory = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
      factory.init(certificate, PASSWORD.toCharArray())
      return SSLContext.getInstance("TLS").apply {
        init(factory.keyManagers, arrayOf(trustManager), null)
      }
    }
  }
}
