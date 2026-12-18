import { z } from "zod";
import type {
  catalogPage, catalogTitle, CatalogSection, discoverBody, episode, episodeParams,
  MediaType, searchQuery, sectionQuery, titleDetails, TitleId,
} from "./contract";
import { CatalogError } from "./errors";
import { tmdb } from "./tmdb";

const info = z.object({
  id: z.int().positive().max(9999999999),
  overview: z.string().nullish(),
  poster_path: z.string().nullish(),
  backdrop_path: z.string().nullish(),
  vote_average: z.number().min(0).max(10).nullish(),
});

const providerMovie = info.extend({
  title: z.string().min(1),
  release_date: z.string().nullish(),
});
const providerShow = info.extend({
  name: z.string().min(1),
  first_air_date: z.string().nullish(),
});
const providerSeason = z.object({
  name: z.string(),
  season_number: z.int().nonnegative(),
  episode_count: z.int().nonnegative(),
});
const providerMovieDetails = providerMovie.extend({ runtime: z.int().nonnegative().nullish() });
const providerShowDetails = providerShow.extend({ seasons: z.array(providerSeason) });
const providerEpisode = z.object({
  name: z.string().min(1),
  season_number: z.int().nonnegative(),
  episode_number: z.int().positive(),
  air_date: z.string().nullish(),
  runtime: z.int().nonnegative().nullish(),
  overview: z.string().nullish(),
});
const providerPage = z.object({
  page: z.int().positive(),
  results: z.array(z.unknown()),
  total_pages: z.int().nonnegative(),
  total_results: z.int().nonnegative(),
});
const searchResult = z.discriminatedUnion("media_type", [
  providerMovie.extend({ media_type: z.literal("movie") }),
  providerShow.extend({ media_type: z.literal("tv") }),
  z.object({ media_type: z.literal("person") }),
]);
const isoDate = z.iso.date();

type Movie = z.output<typeof providerMovie>;
type Show = z.output<typeof providerShow>;

function readProvider<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new CatalogError("CATALOG_PROVIDER_ERROR");
  return result.data;
}

function commonFields(kind: MediaType, entry: z.output<typeof info>) {
  return {
    titleId: `${kind}:${entry.id}`,
    overview: entry.overview ?? "",
    posterPath: entry.poster_path || null,
    backdropPath: entry.backdrop_path || null,
    rating: entry.vote_average ?? null,
  };
}

function movieTitle(entry: Movie) {
  return {
    ...commonFields("movie", entry),
    mediaType: "movie" as const,
    title: entry.title,
    releaseDate: isoDate.safeParse(entry.release_date).data ?? null,
  };
}

function showTitle(entry: Show) {
  return {
    ...commonFields("tv", entry),
    mediaType: "tv" as const,
    title: entry.name,
    releaseDate: isoDate.safeParse(entry.first_air_date).data ?? null,
  };
}

function normalizePage(payload: unknown, kind: MediaType | "all"): Omit<z.output<typeof catalogPage>, "success"> {
  const { page, results, total_pages, total_results } = readProvider(providerPage, payload);
  const data: z.output<typeof catalogTitle>[] = [];
  for (const entry of results) {
    if (kind === "movie") {
      data.push(movieTitle(readProvider(providerMovie, entry)));
    } else if (kind === "tv") {
      data.push(showTitle(readProvider(providerShow, entry)));
    } else {
      const match = readProvider(searchResult, entry);
      if (match.media_type === "movie") data.push(movieTitle(match));
      if (match.media_type === "tv") data.push(showTitle(match));
    }
  }
  return { data, meta: { page, totalPages: total_pages, totalResults: total_results } };
}

export async function browse(section: CatalogSection, input: z.output<typeof sectionQuery>) {
  return normalizePage(await tmdb.section(section, input), input.mediaType);
}

export async function search(input: z.output<typeof searchQuery>) {
  return normalizePage(await tmdb.search(input), input.mediaType);
}

export async function discover(input: z.output<typeof discoverBody>) {
  return normalizePage(await tmdb.discover(input), input.mediaType);
}

function splitTitleId(titleId: TitleId): [MediaType, string] {
  const [kind, id] = titleId.split(":");
  return [kind === "movie" ? "movie" : "tv", id];
}

export async function getTitle(titleId: TitleId, language: string): Promise<z.output<typeof titleDetails>> {
  const [kind, id] = splitTitleId(titleId);
  const body = await tmdb.title(kind, id, language);
  if (kind === "movie") {
    const movie = readProvider(providerMovieDetails, body);
    if (String(movie.id) !== id) throw new CatalogError("CATALOG_PROVIDER_ERROR");
    return { ...movieTitle(movie), runtimeMinutes: movie.runtime || null };
  }

  const show = readProvider(providerShowDetails, body);
  if (String(show.id) !== id) throw new CatalogError("CATALOG_PROVIDER_ERROR");
  return {
    ...showTitle(show),
    seasons: show.seasons.map((season) => ({
      title: season.name,
      seasonNumber: season.season_number,
      episodeCount: season.episode_count,
    })),
  };
}

export async function getEpisode(params: z.output<typeof episodeParams>, language: string): Promise<z.output<typeof episode>> {
  const [, id] = splitTitleId(params.titleId);
  const entry = readProvider(providerEpisode, await tmdb.episode(id, params, language));
  if (entry.season_number !== Number(params.seasonNumber) || entry.episode_number !== Number(params.episodeNumber)) {
    throw new CatalogError("CATALOG_PROVIDER_ERROR");
  }
  return {
    titleId: params.titleId,
    title: entry.name,
    seasonNumber: entry.season_number,
    episodeNumber: entry.episode_number,
    airDate: isoDate.safeParse(entry.air_date).data ?? null,
    runtimeMinutes: entry.runtime || null,
    overview: entry.overview ?? "",
  };
}
