import "server-only";

import type { z } from "zod";
import type { CatalogSection, discoverBody, episodeParams, MediaType, searchQuery, sectionQuery } from "./contract";
import { CatalogError } from "./errors";

type Parameters = Record<string, string | number | undefined>;

const sortOptions = {
  movie: { popularity: "popularity.desc", rating: "vote_average.desc", "release-date": "primary_release_date.desc" },
  tv: { popularity: "popularity.desc", rating: "vote_average.desc", "release-date": "first_air_date.desc" },
};

async function get(path: string, parameters: Parameters, missingIsNotFound = false): Promise<unknown> {
  const accessToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_KEY;
  if (!accessToken && !apiKey) throw new CatalogError("INTERNAL_ERROR");

  const baseUrl = process.env.TMDB_BASE_URL ?? "https://api.themoviedb.org/3/";
  const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : baseUrl + "/");
  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const headers = new Headers({ Accept: "application/json" });
  if (accessToken) headers.set("Authorization", "Bearer " + accessToken);
  else if (apiKey) url.searchParams.set("api_key", apiKey);

  const signal = AbortSignal.timeout(5_000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal,
      cache: "no-store",
      redirect: "manual",
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const notFound = response.status === 404 && missingIsNotFound;
      throw new CatalogError(notFound ? "CATALOG_NOT_FOUND" : "CATALOG_PROVIDER_ERROR");
    }
    return await response.json();
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    throw new CatalogError(signal.aborted ? "CATALOG_PROVIDER_TIMEOUT" : "CATALOG_PROVIDER_ERROR");
  }
}

export const tmdb = {
  section(section: CatalogSection, { language, mediaType, page }: z.output<typeof sectionQuery>) {
    const paths = {
      trending: `trending/${mediaType}/week`,
      popular: `${mediaType}/popular`,
      "top-rated": `${mediaType}/top_rated`,
    };
    return get(paths[section], { language, page });
  },
  search({ q, language, mediaType, page }: z.output<typeof searchQuery>) {
    const kind = mediaType === "all" ? "multi" : mediaType;
    return get(`search/${kind}`, { query: q.trim(), language, page, include_adult: "false" });
  },
  discover({ mediaType, language, page, genreIds, year, minRating, sortBy }: z.output<typeof discoverBody>) {
    const yearField = mediaType === "movie" ? "primary_release_year" : "first_air_date_year";
    return get(`discover/${mediaType}`, {
      language,
      page,
      with_genres: genreIds?.join(","),
      [yearField]: year,
      "vote_average.gte": minRating,
      sort_by: sortOptions[mediaType][sortBy],
      include_adult: "false",
    });
  },
  title(mediaType: MediaType, id: string, language: string) {
    return get(`${mediaType}/${id}`, { language }, true);
  },
  episode(id: string, { seasonNumber, episodeNumber }: z.output<typeof episodeParams>, language: string) {
    return get(`tv/${id}/season/${seasonNumber}/episode/${episodeNumber}`, { language }, true);
  },
};
