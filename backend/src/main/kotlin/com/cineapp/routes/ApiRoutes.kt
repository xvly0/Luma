package com.cineapp.routes

import com.cineapp.models.ErrorResponse
import com.cineapp.models.HealthResponse
import com.cineapp.services.CatalogService
import com.cineapp.services.DomainResolver
import com.cineapp.services.StreamResolver
import io.ktor.http.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

fun Route.apiRoutes() {
    route("/api") {
        get("/health") {
            val domain = DomainResolver.ensureActiveDomain()
            call.respond(
                HealthResponse(
                    status = "ok",
                    activeDomain = domain,
                    cdnUrl = DomainResolver.currentCdnUrl()
                )
            )
        }

        get("/home") {
            val filter = call.request.queryParameters["filter"] ?: "all"
            val home = CatalogService.getHome(filter)
            call.respond(home)
        }

        get("/genres") {
            call.respond(CatalogService.getGenres())
        }

        get("/search") {
            val q = call.request.queryParameters["q"] ?: ""
            val type = call.request.queryParameters["type"] ?: "all"
            val genreId = call.request.queryParameters["genre"]?.toIntOrNull()
            val page = call.request.queryParameters["page"]?.toIntOrNull() ?: 1
            val sort = call.request.queryParameters["sort"] ?: "views"
            call.respond(CatalogService.search(q, type, genreId, page, sort))
        }

        get("/title/{id}/{slug?}") {
            val id = call.parameters["id"]?.toIntOrNull()
            if (id == null) {
                call.respond(HttpStatusCode.BadRequest, ErrorResponse("ID titolo non valido"))
                return@get
            }
            val slug = call.parameters["slug"] ?: ""
            call.respond(CatalogService.getTitleDetail(id, slug))
        }

        get("/title/{id}/{slug}/season/{seasonNumber}") {
            val id = call.parameters["id"]?.toIntOrNull()
            val slug = call.parameters["slug"] ?: ""
            val seasonNumber = call.parameters["seasonNumber"]?.toIntOrNull()
            if (id == null || seasonNumber == null) {
                call.respond(HttpStatusCode.BadRequest, ErrorResponse("Parametri stagione non validi"))
                return@get
            }
            call.respond(CatalogService.getSeasonEpisodes(id, slug, seasonNumber))
        }

        get("/stream/{id}") {
            val id = call.parameters["id"]?.toIntOrNull()
            if (id == null) {
                call.respond(HttpStatusCode.BadRequest, ErrorResponse("ID titolo non valido"))
                return@get
            }
            val episodeId = call.request.queryParameters["episodeId"]?.toIntOrNull()
            val refresh = call.request.queryParameters["refresh"] == "1"
            call.respond(StreamResolver.resolveHls(id, episodeId, forceRefresh = refresh))
        }

        get("/preview/{id}/{slug?}") {
            val id = call.parameters["id"]?.toIntOrNull()
            if (id == null) {
                call.respond(HttpStatusCode.BadRequest, ErrorResponse("ID titolo non valido"))
                return@get
            }
            val slug = call.parameters["slug"] ?: ""
            val refresh = call.request.queryParameters["refresh"] == "1"
            val embedUrl = CatalogService.getPreviewEmbedUrl(id, slug, forceRefresh = refresh)
            if (embedUrl.isNullOrBlank()) {
                call.respond(HttpStatusCode.NotFound, ErrorResponse("Anteprima non disponibile"))
                return@get
            }
            call.respond(StreamResolver.resolvePreviewHls(id, embedUrl, forceRefresh = refresh))
        }
    }
}
