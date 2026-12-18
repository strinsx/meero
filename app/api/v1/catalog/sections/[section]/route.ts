import { section, sectionQuery } from "@/lib/catalog/contract";
import { catalogResponse, query, validate } from "@/lib/catalog/http";
import { browse } from "@/lib/catalog/service";

export async function GET(request: Request, context: RouteContext<"/api/v1/catalog/sections/[section]">) {
  return catalogResponse(async () => browse(
    validate(section, (await context.params).section),
    query(request, sectionQuery),
  ));
}
