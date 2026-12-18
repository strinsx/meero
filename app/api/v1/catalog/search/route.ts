import { searchQuery } from "@/lib/catalog/contract";
import { catalogResponse, query } from "@/lib/catalog/http";
import { search } from "@/lib/catalog/service";

export function GET(request: Request) {
  return catalogResponse(() => search(query(request, searchQuery)));
}
