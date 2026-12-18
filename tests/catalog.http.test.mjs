import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const catalog = "/api/v1/catalog";
const credential = "simulated-tmdb-read-token";
const movie = { id: 42, title: "The Movie", release_date: "2020-10-10", runtime: 98 };
const show = {
  id: 42,
  name: "The Show",
  first_air_date: "2021-10-10",
  seasons: [{ season_number: 1, name: "Season 1", episode_count: 8 }],
};
const page = (...results) => ({ page: 1, results, total_pages: 2, total_results: 21 });
const requests = [];
const ajv = addFormats(new Ajv({ strict: false }));
let provider;
let next;
let origin;
let spec;

before(async () => {
  provider = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    requests.push({ method: req.method, url, authorization: req.headers.authorization });
    const replies = {
      "/3/trending/movie/week": page(movie),
      "/3/movie/popular": page(),
      "/3/tv/top_rated": page(show),
      "/3/search/multi": page(
        { ...movie, media_type: "movie" },
        { id: 42, name: "Person", media_type: "person" },
        { ...show, media_type: "tv" },
      ),
      "/3/discover/movie": page(movie),
      "/3/discover/tv": page(show),
      "/3/movie/42": { ...movie, privateField: credential },
      "/3/tv/42": show,
      "/3/tv/42/season/0/episode/1": {
        id: 203,
        name: "Special",
        season_number: 0,
        episode_number: 1,
        runtime: 44,
      },
    };
    if (url.pathname === "/3/movie/504") {
      // Send headers but keep the body pending to exercise the total fetch timeout.
      res.writeHead(200, { "content-type": "application/json" }).write("{");
      return;
    }
    const failure = {
      "/3/movie/502": [503, { message: credential }],
      "/3/movie/401": [401, { message: credential }],
      "/3/movie/422": [200, { id: 422 }],
      "/3/movie/302": [302, {}],
    }[url.pathname];
    if (url.pathname === "/3/movie/302") res.setHeader("location", "/3/movie/42");
    const [status, body] = failure ??
      (replies[url.pathname] ? [200, replies[url.pathname]] : [404, {}]);
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  await once(provider, "listening");

  next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev",
    "--hostname", "127.0.0.1", "--port", "0"], {
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      TMDB_BASE_URL: `http://127.0.0.1:${provider.address().port}/3/`,
      TMDB_READ_ACCESS_TOKEN: credential,
    },
  });
  let startupError;
  let output = "";
  next.on("error", (error) => { startupError = error; });
  next.stdout.on("data", (chunk) => { output += chunk; });
  next.stderr.on("data", (chunk) => { output += chunk; });

  const deadline = Date.now() + 180_000;
  while (!startupError && next.exitCode === null && Date.now() < deadline) {
    origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin && output.includes("Ready in")) break;
    await delay(50);
  }
  if (startupError) throw startupError;
  assert.ok(origin && output.includes("Ready in"), output || "Next.js produced no startup output.");

  // The published document is also the readiness probe for the catalog routes.
  const res = await fetch(origin + "/api/v1/openapi.json", { signal: AbortSignal.timeout(120_000) });
  assert.equal(res.status, 200, output);
  spec = await res.json();
}, { timeout: 305_000 });

after(async () => {
  if (next?.pid && next.exitCode === null && next.signalCode === null) {
    const exit = once(next, "exit");
    next.kill();
    await exit;
  }
  if (provider) {
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
  }
});

function assertSchema(schema, data) {
  const validate = ajv.compile(schema);
  assert.ok(validate(data), JSON.stringify(validate.errors));
}

async function request(method, path, options = {}) {
  const res = await fetch(origin + path, {
    method,
    body: options.body,
    headers: options.body === undefined ? undefined : { "content-type": "application/json" },
    signal: AbortSignal.timeout(45_000),
  });
  const content = await res.text();
  assert.equal(res.status, options.status ?? 200, content.slice(0, 500));
  assert.ok(!content.includes(credential));
  const data = JSON.parse(content);
  const operation = spec.paths[options.contractPath ?? path.split("?")[0]][method.toLowerCase()];
  assertSchema(operation.responses[res.status].content["application/json"].schema, data);
  return data;
}

test("publishes the v1 OpenAPI contract with single and batch title examples", () => {
  assert.equal(spec.openapi, "3.1.0");
  const { paths } = spec;
  const single = paths[catalog + "/titles/{titleId}"].get;
  const batch = paths[catalog + "/titles"].post;
  const singleInput = single.parameters.find((param) => param.name === "titleId");
  assertSchema(singleInput.schema, singleInput.example);
  for (const content of [
    single.responses[200].content["application/json"],
    batch.requestBody.content["application/json"],
    batch.responses[200].content["application/json"],
  ]) {
    assert.ok(content.example);
    assertSchema(content.schema, content.example);
  }
  const batchSchema = batch.requestBody.content["application/json"].schema;
  assert.equal(ajv.validate(batchSchema, { titleIds: ["tv:42", "tv:42"] }), false);
});

test("guests can browse sections and search across movie and TV titles", async () => {
  const path = catalog + "/sections/{section}";
  const trending = await request("GET", catalog + "/sections/trending", { contractPath: path });
  assert.equal(trending.data[0].titleId, "movie:42");
  assert.deepEqual(trending.meta, { page: 1, totalPages: 2, totalResults: 21 });

  const empty = await request("GET", catalog + "/sections/popular", { contractPath: path });
  assert.deepEqual(empty.data, []);
  const top = await request("GET", catalog + "/sections/top-rated?mediaType=tv&language=fr-FR",
    { contractPath: path });
  assert.equal(top.data[0].title, "The Show");
  assert.equal(requests.at(-1).url.searchParams.get("language"), "fr-FR");

  const search = await request("GET", catalog + "/search?q=One%20%26%20Two%3F");
  assert.deepEqual(search.data.map(({ titleId, title }) => [titleId, title]), [
    ["movie:42", "The Movie"], ["tv:42", "The Show"],
  ]);
  assert.equal(requests.at(-1).url.searchParams.get("query"), "One & Two?");
});

test("complex filters translate to upstream GET queries for both media types", async () => {
  for (const [mediaType, yearField, dateSort] of [
    ["movie", "primary_release_year", "primary_release_date.desc"],
    ["tv", "first_air_date_year", "first_air_date.desc"],
  ]) {
    const result = await request("POST", catalog + "/discover", {
      body: JSON.stringify({ mediaType, genreIds: [18, 27], year: 2025, minRating: 7.5,
        sortBy: "release-date", page: 3, language: "ja-JP" }),
    });
    assert.equal(result.data[0].mediaType, mediaType);
    const { url, method } = requests.at(-1);
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/3/discover/" + mediaType);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      language: "ja-JP", page: "3", with_genres: "18,27",
      [yearField]: "2025", "vote_average.gte": "7.5", sort_by: dateSort, include_adult: "false",
    });
  }
});

test("single and batch details preserve media identity, and TV episodes can be looked up", async () => {
  const single = await request("GET", catalog + "/titles/movie%3A42", {
    contractPath: catalog + "/titles/{titleId}",
  });
  const batch = await request("POST", catalog + "/titles", {
    body: JSON.stringify({ titleIds: ["movie:42", "tv:42"] }),
  });
  assert.deepEqual(batch.data.map(({ titleId, title }) => [titleId, title]), [
    ["movie:42", "The Movie"], ["tv:42", "The Show"],
  ]);
  assert.deepEqual(single.data, batch.data[0]);
  assert.equal(single.data.runtimeMinutes, 98);
  assert.deepEqual(batch.data[1].seasons, [{ seasonNumber: 1, title: "Season 1", episodeCount: 8 }]);

  const episode = await request("GET", catalog + "/titles/tv:42/seasons/0/episodes/1", {
    contractPath: catalog + "/titles/{titleId}/seasons/{seasonNumber}/episodes/{episodeNumber}",
  });
  assert.equal(episode.data.titleId, "tv:42");
  assert.equal(episode.data.episodeNumber, 1);
  assert.equal(episode.data.runtimeMinutes, 44);
  assert.ok(requests.every(({ method, authorization }) =>
    method === "GET" && authorization === "Bearer " + credential));
});

test("invalid inputs fail before contacting TMDB", async () => {
  const before = requests.length;
  for (const [method, suffix, body, pattern] of [
    ["GET", "/sections/unknown", undefined, "/sections/{section}"],
    ["GET", "/sections/popular?page=501", undefined, "/sections/{section}"],
    ["GET", "/search?q=%20", undefined, "/search"],
    ["GET", "/search?q=a&q=b", undefined, "/search"],
    ["GET", "/search?q=a&url=https://example.invalid", undefined, "/search"],
    ["GET", "/titles/movie:0", undefined, "/titles/{titleId}"],
    ["GET", "/titles/movie:01", undefined, "/titles/{titleId}"],
    ["GET", "/titles/batch", undefined, "/titles/{titleId}"],
    ["GET", "/titles/movie:%2F42", undefined, "/titles/{titleId}"],
    ["GET", "/titles/movie:42/seasons/1/episodes/1", undefined,
      "/titles/{titleId}/seasons/{seasonNumber}/episodes/{episodeNumber}"],
    ["POST", "/discover", JSON.stringify({ mediaType: "tv", minRating: 11 }), "/discover"],
    ["POST", "/discover", JSON.stringify({ mediaType: "movie", genreIds: ["18"] }), "/discover"],
    ["POST", "/discover", "{", "/discover"],
    ["POST", "/titles", JSON.stringify({ titleIds: [] }), "/titles"],
    ["POST", "/titles", JSON.stringify({ titleIds: ["movie:42", "movie:42"] }), "/titles"],
    ["POST", "/titles", JSON.stringify({ titleIds: ["movie:42", "person:42"] }), "/titles"],
    ["POST", "/titles", JSON.stringify({ titleIds: Array.from({ length: 11 }, (_, i) =>
      "tv:" + (i + 1)) }), "/titles"],
  ]) {
    const error = await request(method, catalog + suffix, {
      body, contractPath: catalog + pattern, status: 400,
    });
    assert.equal(error.errors[0].code, "INVALID_REQUEST");
  }
  assert.equal(requests.length, before);
});

test("provider failures return stable public errors and redirects are blocked", async () => {
  for (const [id, status, code] of [
    [404, 404, "CATALOG_NOT_FOUND"],
    [502, 502, "CATALOG_PROVIDER_ERROR"],
    [401, 502, "CATALOG_PROVIDER_ERROR"],
    [422, 502, "CATALOG_PROVIDER_ERROR"],
    [302, 502, "CATALOG_PROVIDER_ERROR"],
    [504, 504, "CATALOG_PROVIDER_TIMEOUT"],
  ]) {
    const before = requests.length;
    const error = await request("GET", catalog + "/titles/movie:" + id, {
      contractPath: catalog + "/titles/{titleId}", status,
    });
    assert.equal(error.errors[0].code, code);
    assert.ok(requests.slice(before).every(({ url }) => url.pathname === "/3/movie/" + id));
  }

  const batch = await request("POST", catalog + "/titles", {
    body: JSON.stringify({ titleIds: ["movie:42", "movie:404", "movie:502"] }),
    status: 404,
  });
  assert.equal(batch.errors[0].code, "CATALOG_NOT_FOUND");
});
