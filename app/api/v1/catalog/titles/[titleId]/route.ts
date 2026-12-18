import { localizedQuery, titleId } from "@/lib/catalog/contract";
import { catalogResponse, query, validate } from "@/lib/catalog/http";
import { getTitle } from "@/lib/catalog/service";

export async function GET(request: Request, context: RouteContext<"/api/v1/catalog/titles/[titleId]">) {
  return catalogResponse(async () => {
    const id = validate(titleId, (await context.params).titleId);
    const { language } = query(request, localizedQuery);
    return { data: await getTitle(id, language) };
  });
}
