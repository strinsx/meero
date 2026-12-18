import { z } from "zod";

export const mediaType = z.enum(["movie", "tv"]);
export const section = z.enum(["trending", "popular", "top-rated"]);
export type MediaType = z.output<typeof mediaType>;
export type CatalogSection = z.output<typeof section>;

// Keep identifiers canonical and bounded before using them in provider paths.
const titleIdentifier = z.string().regex(/^(movie|tv):[1-9][0-9]{0,9}$/);
const tvTitleId = z.string().regex(/^tv:[1-9][0-9]{0,9}$/);
export const titleId = titleIdentifier.brand<"TitleId">();
export type TitleId = z.output<typeof titleId>;
const seasonNumber = z.string().regex(/^(0|[1-9][0-9]{0,9})$/);
const episodeNumber = z.string().regex(/^[1-9][0-9]{0,9}$/);
const language = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).default("en-US");
const queryPage = z.string().regex(/^(?:[1-9][0-9]?|[1-4][0-9]{2}|500)$/).default("1");

export const localizedQuery = z.strictObject({ language });
export const sectionQuery = localizedQuery.extend({
  page: queryPage,
  mediaType: mediaType.default("movie"),
});
export const searchQuery = localizedQuery.extend({
  page: queryPage,
  q: z.string().max(200).regex(/\S/),
  mediaType: z.enum(["movie", "tv", "all"]).default("all"),
});
export const episodeParams = z.strictObject({
  titleId: tvTitleId.brand<"TitleId">(),
  seasonNumber,
  episodeNumber,
});

export const discoverBody = localizedQuery.extend({
  mediaType,
  page: z.int().min(1).max(500).default(1),
  genreIds: z.array(z.int().positive().max(9999999999)).min(1).max(10).optional()
    .describe("All listed genres must match."),
  year: z.int().min(1000).max(9999).optional(),
  minRating: z.number().min(0).max(10).optional(),
  sortBy: z.enum(["popularity", "rating", "release-date"]).default("popularity"),
});

export const batchBody = localizedQuery.extend({
  titleIds: z.array(titleId).min(1).max(10)
    .refine((ids) => new Set(ids).size === ids.length)
    .meta({ uniqueItems: true }),
});

export const catalogTitle = z.strictObject({
  titleId: titleIdentifier,
  mediaType,
  title: z.string().min(1),
  overview: z.string(),
  posterPath: z.string().nullable(),
  backdropPath: z.string().nullable(),
  releaseDate: z.iso.date().nullable().describe("Release date for movies, first air date for TV shows."),
  rating: z.number().min(0).max(10).nullable(),
});

export const runtimeMinutes = z.int().positive().nullable();
export const season = z.strictObject({
  title: z.string(),
  seasonNumber: z.int().nonnegative(),
  episodeCount: z.int().nonnegative(),
});

export const titleDetails = z.discriminatedUnion("mediaType", [
  catalogTitle.extend({ mediaType: z.literal("movie"), runtimeMinutes }),
  catalogTitle.extend({ mediaType: z.literal("tv"), seasons: z.array(season) }),
]);

export const episode = z.strictObject({
  titleId: tvTitleId,
  title: z.string().min(1),
  seasonNumber: z.int().nonnegative(),
  episodeNumber: z.int().positive(),
  airDate: z.iso.date().nullable(),
  runtimeMinutes,
  overview: z.string(),
});

export const pagination = z.strictObject({
  page: z.int().positive(),
  totalPages: z.int().nonnegative(),
  totalResults: z.int().nonnegative(),
});

export function successSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({ success: z.literal(true), data });
}

export const catalogPage = successSchema(z.array(catalogTitle)).extend({ meta: pagination });

export const catalogErrors = {
  INVALID_REQUEST: { status: 400, message: "The catalog request is invalid." },
  CATALOG_NOT_FOUND: { status: 404, message: "The requested catalog entry was not found." },
  INTERNAL_ERROR: { status: 500, message: "The catalog request could not be completed." },
  CATALOG_PROVIDER_ERROR: { status: 502, message: "The catalog provider could not complete the request." },
  CATALOG_PROVIDER_TIMEOUT: { status: 504, message: "The catalog provider timed out." },
} as const;

export type CatalogErrorCode = keyof typeof catalogErrors;

export function errorSchema(code: CatalogErrorCode) {
  return z.strictObject({
    success: z.literal(false),
    errors: z.tuple([z.strictObject({ code: z.literal(code), message: z.string() })]),
  });
}
