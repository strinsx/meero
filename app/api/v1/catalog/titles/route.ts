import { batchBody } from "@/lib/catalog/contract";
import { catalogResponse, jsonBody } from "@/lib/catalog/http";
import { getTitle } from "@/lib/catalog/service";

export function POST(request: Request) {
  return catalogResponse(async () => {
    const { titleIds, language } = await jsonBody(request, batchBody);
    const results = await Promise.allSettled(titleIds.map((titleId) => getTitle(titleId, language)));
    const data = results.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    return { data };
  });
}
