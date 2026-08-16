import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

type TravelRuntimeEnv = CloudflareEnv & { AI?: Ai };

type Segment = {
  from: string | null;
  to: string | null;
  departure: string | null;
  arrival: string | null;
  train: string | null;
  carrier: string | null;
  platform: string | null;
  track: string | null;
};

type Plan = { segments: Segment[] };

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (!origin) return true;
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function clean(value: unknown, max = 120): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, max) : null;
}

function parsePlan(value: unknown): Plan | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = (value as Record<string, unknown>).segments;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return null;
  const segments = raw.map((item): Segment | null => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const r = item as Record<string, unknown>;
    return {
      from: clean(r.from),
      to: clean(r.to),
      departure: clean(r.departure, 60),
      arrival: clean(r.arrival, 60),
      train: clean(r.train, 80),
      carrier: clean(r.carrier, 80),
      platform: clean(r.platform, 30),
      track: clean(r.track, 30),
    };
  }).filter((item): item is Segment => Boolean(item));
  if (!segments.length || !segments.some((s) => s.from || s.to || s.train || s.departure)) return null;
  return { segments };
}

function extractJson(result: unknown): unknown {
  if (typeof result === "object" && result !== null && !Array.isArray(result)) {
    const r = result as Record<string, unknown>;
    if (r.response && typeof r.response === "string") {
      try { return JSON.parse(r.response); } catch { return null; }
    }
    if (r.segments) return r;
  }
  return null;
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BYTES + 512_000) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }

  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ error: "invalid_form" }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });
  if (!ALLOWED.has(file.type) || file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: "invalid_file" }, { status: file.size > MAX_BYTES ? 413 : 415 });
  }

  const runtime = env as TravelRuntimeEnv;
  if (!runtime.AI) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  try {
    const converted = await runtime.AI.toMarkdown(
      { name: file.name.slice(0, 120) || "ticket", blob: new Blob([await file.arrayBuffer()], { type: file.type }) },
      { conversionOptions: { pdf: { metadata: false }, image: { descriptionLanguage: "pl" } } },
    );
    const conversion = Array.isArray(converted) ? converted[0] : converted;
    if (!conversion || conversion.format === "error" || !("data" in conversion) || typeof conversion.data !== "string") {
      return NextResponse.json({ error: "unreadable" }, { status: 422 });
    }
    const sourceText = conversion.data.slice(0, 24_000);
    const schema = {
      type: "object",
      properties: {
        segments: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            properties: {
              from: { type: ["string", "null"] },
              to: { type: ["string", "null"] },
              departure: { type: ["string", "null"] },
              arrival: { type: ["string", "null"] },
              train: { type: ["string", "null"] },
              carrier: { type: ["string", "null"] },
              platform: { type: ["string", "null"] },
              track: { type: ["string", "null"] },
            },
            required: ["from", "to", "departure", "arrival", "train", "carrier", "platform", "track"],
            additionalProperties: false,
          },
        },
      },
      required: ["segments"],
      additionalProperties: false,
    } as const;
    const aiResult = await runtime.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
      messages: [
        { role: "system", content: "Extract railway journey facts from ticket text. Never guess or infer a station, date, time, train, platform, track or carrier. Preserve official Polish station names exactly as printed. If a fact is absent or uncertain, return null. Split transfers into separate ordered segments. Output JSON only." },
        { role: "user", content: sourceText },
      ],
      response_format: { type: "json_schema", json_schema: schema },
      max_tokens: 1200,
    });
    const plan = parsePlan(extractJson(aiResult));
    if (!plan) return NextResponse.json({ error: "unreadable" }, { status: 422 });
    return NextResponse.json(plan, {
      headers: {
        "cache-control": "private, no-store, max-age=0",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    console.error(JSON.stringify({ message: "travel_plan.analysis_failed" }));
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
