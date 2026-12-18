import { z } from "zod";
import {
  batchBody, catalogErrors, catalogPage, discoverBody, episode, episodeParams,
  errorSchema, localizedQuery, searchQuery, section, sectionQuery, successSchema,
  titleDetails, titleId, type CatalogErrorCode,
} from "./contract";

function schemaFor(schema: z.ZodType, io: "input" | "output" = "output") {
  const jsonSchema = z.toJSONSchema(schema, { io });
  delete jsonSchema.$schema;
  return jsonSchema;
}

function parameters(schema: z.ZodObject, location: "path" | "query", examples?: Record<string, string>) {
  const { properties = {}, required = [] } = schemaFor(schema, "input");
  return Object.entries(properties).map(([name, schema]) => ({
    name,
    in: location,
    required: location === "path" || required.includes(name),
    schema,
    example: examples?.[name],
  }));
}

function content(schema: z.ZodType, example?: unknown, io?: "input") {
  return { "application/json": { schema: schemaFor(schema, io), example } };
}

function requestBody(schema: z.ZodType, example?: unknown) {
  return { required: true, content: content(schema, example, "input") };
}

function responses(schema: z.ZodType, options: { example?: unknown; lookup?: boolean } = {}) {
  const codes: CatalogErrorCode[] = [
    "INVALID_REQUEST", "INTERNAL_ERROR", "CATALOG_PROVIDER_ERROR", "CATALOG_PROVIDER_TIMEOUT",
  ];
  if (options.lookup) codes.push("CATALOG_NOT_FOUND");
  const failures = codes.map((code) => {
    const { status, message } = catalogErrors[code];
    return [status, {
      description: message,
      content: content(errorSchema(code), { success: false, errors: [{ code, message }] }),
    }];
  });
  return {
    200: { description: "Catalog query succeeded.", content: content(schema, options.example) },
    ...Object.fromEntries(failures),
  };
}

const movieExample = {
  titleId: "movie:42",
  mediaType: "movie",
  title: "The Movie",
  overview: "",
  posterPath: null,
  backdropPath: null,
  releaseDate: "2020-10-10",
  rating: null,
  runtimeMinutes: 98,
} satisfies z.output<typeof titleDetails>;

const showExample = {
  titleId: "tv:42",
  mediaType: "tv",
  title: "The Show",
  overview: "",
  posterPath: null,
  backdropPath: null,
  releaseDate: "2021-10-10",
  rating: null,
  seasons: [{ seasonNumber: 1, title: "Season 1", episodeCount: 8 }],
} satisfies z.output<typeof titleDetails>;

export function openApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Meero API",
      version: "1.0.0",
      description: "Public catalog queries for guests. Unknown or repeated query parameters are rejected.",
    },
    paths: {
      "/api/v1/catalog/sections/{section}": {
        get: {
          operationId: "browseCatalogSection",
          summary: "Browse weekly trending, popular or top-rated titles",
          parameters: [
            ...parameters(z.strictObject({ section }), "path", { section: "trending" }),
            ...parameters(sectionQuery, "query"),
          ],
          responses: responses(catalogPage),
        },
      },
      "/api/v1/catalog/search": {
        get: {
          operationId: "searchCatalog",
          summary: "Search for movies and TV shows",
          description: "Combined search omits people. Pagination totals describe the source search before filtering.",
          parameters: parameters(searchQuery, "query", { q: "The Show" }),
          responses: responses(catalogPage),
        },
      },
      "/api/v1/catalog/discover": {
        post: {
          operationId: "discoverCatalogTitles",
          summary: "Find titles that match several filters",
          requestBody: requestBody(discoverBody, { mediaType: "movie", genreIds: [18, 27], minRating: 7 }),
          responses: responses(catalogPage),
        },
      },
      "/api/v1/catalog/titles/{titleId}": {
        get: {
          operationId: "getCatalogTitle",
          summary: "Look up movie or TV show details",
          parameters: [
            ...parameters(z.strictObject({ titleId }), "path", { titleId: movieExample.titleId }),
            ...parameters(localizedQuery, "query"),
          ],
          responses: responses(successSchema(titleDetails), {
            lookup: true,
            example: { success: true, data: movieExample },
          }),
        },
      },
      "/api/v1/catalog/titles/batch": {
        post: {
          operationId: "getCatalogTitles",
          summary: "Look up details for up to ten distinct title identifiers",
          description: "Returns details in request order. If any title lookup fails, the batch reports the first failure in request order.",
          requestBody: requestBody(batchBody, { titleIds: [movieExample.titleId, showExample.titleId] }),
          responses: responses(successSchema(z.array(titleDetails)), {
            lookup: true,
            example: { success: true, data: [movieExample, showExample] },
          }),
        },
      },
      "/api/v1/catalog/titles/{titleId}/seasons/{seasonNumber}/episodes/{episodeNumber}": {
        get: {
          operationId: "getCatalogEpisode",
          summary: "Look up a TV episode, including its runtime",
          parameters: [
            ...parameters(episodeParams, "path", { titleId: showExample.titleId, seasonNumber: "0", episodeNumber: "1" }),
            ...parameters(localizedQuery, "query"),
          ],
          responses: responses(successSchema(episode), { lookup: true }),
        },
      },
    },
  };
}
