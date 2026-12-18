import { z } from "zod";
import { catalogErrors } from "./contract";
import { CatalogError } from "./errors";

const emptyQuery = z.strictObject({});

export function validate<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new CatalogError("INVALID_REQUEST");
  return result.data;
}

export function query<T extends z.ZodObject>(request: Request, schema: T): z.output<T> {
  const params = new URL(request.url).searchParams;
  const values = new Map<string, string>();
  for (const [name, value] of params) {
    if (values.has(name) || !Object.hasOwn(schema.shape, name)) {
      throw new CatalogError("INVALID_REQUEST");
    }
    values.set(name, value);
  }
  return validate(schema, Object.fromEntries(values));
}

export async function jsonBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  query(request, emptyQuery);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new CatalogError("INVALID_REQUEST");
  }
  const input: unknown = await request.json().catch(() => {
    throw new CatalogError("INVALID_REQUEST");
  });
  return validate(schema, input);
}

export async function catalogResponse<T>(
  load: () => Promise<{ data: T; meta?: unknown }>,
): Promise<Response> {
  try {
    return Response.json({ success: true, ...await load() });
  } catch (error) {
    const code = error instanceof CatalogError ? error.code : "INTERNAL_ERROR";
    const { status, message } = catalogErrors[code];
    return Response.json({ success: false, errors: [{ code, message }] }, { status });
  }
}
