import { episodeParams, localizedQuery } from "@/lib/catalog/contract";
import { catalogResponse, query, validate } from "@/lib/catalog/http";
import { getEpisode } from "@/lib/catalog/service";

type EpisodeRoute = RouteContext<"/api/v1/catalog/titles/[titleId]/seasons/[seasonNumber]/episodes/[episodeNumber]">;

export async function GET(request: Request, context: EpisodeRoute) {
  return catalogResponse(async () => {
    const params = validate(episodeParams, await context.params);
    const { language } = query(request, localizedQuery);
    return { data: await getEpisode(params, language) };
  });
}
