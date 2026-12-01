package com.vela.app

import android.content.Context
import com.cineapp.models.ErrorResponse
import com.cineapp.routes.apiRoutes
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.cio.*
import io.ktor.server.engine.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.cors.routing.*
import io.ktor.server.plugins.statuspages.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.json.Json
import java.io.IOException

object VelaLocalServer {
    const val HOST = "127.0.0.1"
    const val PORT = 18080

    @Volatile
    private var engine: EmbeddedServer<CIOApplicationEngine, CIOApplicationEngine.Configuration>? = null

    fun baseUrl(): String = "http://$HOST:$PORT/"

    @Synchronized
    fun ensureStarted(appContext: Context) {
        if (engine != null) return
        val assets = appContext.assets
        val server = embeddedServer(CIO, port = PORT, host = HOST) {
            install(ContentNegotiation) {
                json(
                    Json {
                        prettyPrint = false
                        ignoreUnknownKeys = true
                        encodeDefaults = true
                    }
                )
            }

            install(CORS) {
                anyHost()
                allowMethod(HttpMethod.Get)
                allowMethod(HttpMethod.Post)
                allowMethod(HttpMethod.Options)
                allowHeader(HttpHeaders.ContentType)
                allowHeader(HttpHeaders.Authorization)
            }

            install(StatusPages) {
                exception<Throwable> { call, cause ->
                    call.respond(
                        HttpStatusCode.BadGateway,
                        ErrorResponse(cause.message ?: "Errore interno del server locale")
                    )
                }
            }

            routing {
                apiRoutes()

                route("/api/update") {
                    get("/status") {
                        call.respond(VelaUpdater.getInstance(appContext).status())
                    }
                    post("/check") {
                        val manual = call.request.queryParameters["manual"].let { it == "1" || it == "true" }
                        val updater = VelaUpdater.getInstance(appContext)
                        updater.checkAsync(manual)
                        call.respond(updater.status())
                    }
                    post("/install") {
                        val updater = VelaUpdater.getInstance(appContext)
                        updater.installAsync()
                        call.respond(updater.status())
                    }
                    post("/dismiss") {
                        val updater = VelaUpdater.getInstance(appContext)
                        updater.dismiss()
                        call.respond(updater.status())
                    }
                }

                get("{...}") {
                    val reqPath = call.request.path().trimStart('/')
                    if (reqPath.startsWith("api/")) {
                        call.respond(HttpStatusCode.NotFound, ErrorResponse("Endpoint non trovato"))
                        return@get
                    }
                    val target = if (reqPath.isEmpty()) "index.html" else reqPath
                    val bytes = readAssetBytes(assets, "web/$target")
                    if (bytes != null) {
                        val contentType = contentTypeFor(target)
                        if (target.startsWith("assets/")) {
                            call.response.header(HttpHeaders.CacheControl, "public, max-age=31536000, immutable")
                        } else {
                            call.response.header(HttpHeaders.CacheControl, "no-cache")
                        }
                        call.respondBytes(bytes, contentType)
                    } else {
                        val indexBytes = readAssetBytes(assets, "web/index.html")
                        if (indexBytes != null) {
                            call.response.header(HttpHeaders.CacheControl, "no-cache")
                            call.respondBytes(indexBytes, ContentType.Text.Html.withCharset(Charsets.UTF_8))
                        } else {
                            call.respond(HttpStatusCode.NotFound, "Frontend assets missing")
                        }
                    }
                }
            }
        }
        server.start(wait = false)
        engine = server
    }

    private fun readAssetBytes(assets: android.content.res.AssetManager, path: String): ByteArray? {
        return try {
            assets.open(path).use { it.readBytes() }
        } catch (_: IOException) {
            null
        }
    }

    private fun contentTypeFor(path: String): ContentType {
        val ext = path.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html", "htm" -> ContentType.Text.Html.withCharset(Charsets.UTF_8)
            "js", "mjs" -> ContentType.Application.JavaScript.withCharset(Charsets.UTF_8)
            "css" -> ContentType.Text.CSS.withCharset(Charsets.UTF_8)
            "json" -> ContentType.Application.Json.withCharset(Charsets.UTF_8)
            "svg" -> ContentType.Image.SVG
            "png" -> ContentType.Image.PNG
            "jpg", "jpeg" -> ContentType.Image.JPEG
            "webp" -> ContentType("image", "webp")
            "gif" -> ContentType.Image.GIF
            "ico" -> ContentType("image", "x-icon")
            "woff2" -> ContentType("font", "woff2")
            "woff" -> ContentType("font", "woff")
            else -> ContentType.Application.OctetStream
        }
    }
}
