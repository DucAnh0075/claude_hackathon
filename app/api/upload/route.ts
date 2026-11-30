import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { json, preflight } from "@/lib/cors";

export const dynamic = "force-dynamic";

const ALLOWED_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const MAX_SIZE_BYTES = 25 * 1024 * 1024;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function OPTIONS() {
  return preflight();
}

/** Token endpoint for upload() from "@vercel/blob/client" (handleUploadUrl: "/api/upload"). */
export async function POST(req: Request) {
  try {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return json(
        {
          error:
            "BLOB_READ_WRITE_TOKEN is not configured, so uploads are disabled. Pass existing image URLs to POST /api/jobs instead.",
        },
        501,
      );
    }

    let body: HandleUploadBody;
    try {
      body = (await req.json()) as HandleUploadBody;
    } catch {
      return json({ error: "Request body must be JSON" }, 400);
    }

    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ALLOWED_CONTENT_TYPES,
        maximumSizeInBytes: MAX_SIZE_BYTES,
        addRandomSuffix: true,
      }),
    });

    return json(result);
  } catch (err) {
    console.error("[POST /api/upload]", err);
    return json({ error: errorMessage(err) }, 500);
  }
}
