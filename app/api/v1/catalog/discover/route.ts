import { discoverBody } from "@/lib/catalog/contract";
import { catalogResponse, jsonBody } from "@/lib/catalog/http";
import { discover } from "@/lib/catalog/service";

export function POST(request: Request) {
  return catalogResponse(async () => discover(await jsonBody(request, discoverBody)));
}
