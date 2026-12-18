import { openApiDocument } from "@/lib/catalog/openapi";

export function GET() {
  return Response.json(openApiDocument());
}
