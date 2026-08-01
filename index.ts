import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BACKEND_URL = (process.env.BACKEND_URL ?? "").replace(/\/$/, "");
const PORT = Number(process.env.PORT ?? 8000);
const REQUEST_TIMEOUT = Number(process.env.REQUEST_TIMEOUT ?? 600_000);

async function handleTranscription(req: Request, path: string): Promise<Response> {
  let audioPath: string;
  let auth: string | null;
  let backendEndpoint: string;
  let backendResponse: Response;
  let controller: AbortController;
  let fileField: FormDataEntryValue | null;
  let form: FormData;
  let headers: Record<string, string>;
  let originalBytes: Uint8Array;
  let originalName: string;
  let outForm: FormData;
  let timeout: ReturnType<typeof setTimeout>;
  let wavBytes: Uint8Array;

  try {
    form = await req.formData();
  }

  catch {
    return Response.json({ error: "Could not parse multipart form." }, { status: 400 });
  }

  fileField = form.get("file");

  if (!(fileField instanceof Blob)) {
    return Response.json({ error: "No file field found in multipart form." }, { status: 400 });
  }

  originalBytes = new Uint8Array(await fileField.arrayBuffer());
  originalName = (fileField as File).name ?? "audio";

  console.log(`Input: ${originalName} (${originalBytes.byteLength} bytes)`);

  try {
    ({ audioPath, wavBytes } = await transcodeToWav(originalBytes));
  }

  catch (err) {
    console.error("Transcode failed:", err);

    return Response.json({ error: `Transcode failed: ${(err as Error).message}` }, { status: 422 });
  }

  try {
    outForm = new FormData();
    outForm.set("file", new Blob([wavBytes as BlobPart], { type: "audio/wav" }), "audio.wav");

    for (const [key, value] of form.entries()) {
      if (key === "file") {
        continue;
      }

      outForm.append(key, value as string);
    }

    headers = {};
    auth = req.headers.get("authorization");

    if (auth) {
      headers["authorization"] = auth;
    }

    backendEndpoint = `${BACKEND_URL}${path}`;
    controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
      backendResponse = await fetch(backendEndpoint, {
        method: "POST",
        body: outForm,
        headers,
        signal: controller.signal,
      });
    }

    catch (err) {
      if ((err as Error).name === "AbortError") {
        console.error(`Backend timed out after ${REQUEST_TIMEOUT}ms:`, backendEndpoint);

        return Response.json({ error: `Backend request timed out after ${REQUEST_TIMEOUT}ms.` }, { status: 504 });
      }

      console.error("Backend request failed:", err);

      return Response.json(
        { error: `Could not reach backend at ${backendEndpoint}: ${(err as Error).message}` }, { status: 502 });
    }

    finally {
      clearTimeout(timeout);
    }

    try {
      const contentType = backendResponse.headers.get("content-type") ?? "application/json";

      console.log(
        `Backend response:\n` +
        `  Status code: ${backendResponse.status}\n` +
        `  Headers:\n` +
        [...backendResponse.headers].map(([name, value]) => `    ${name}: ${value}`).join("\n"));

      if (!contentType.includes("json")) {
        return new Response(backendResponse.body, {
          status: backendResponse.status,
          headers: {
            "Content-Type": contentType,
          },
        });
      }

      const body = await backendResponse.arrayBuffer();

      try {
        const formattedBody = JSON.stringify(JSON.parse(new TextDecoder().decode(body)), null, 2)
          .split("\n")
          .map((line) => `    ${line}`)
          .join("\n");

        console.log(`  Body:\n${formattedBody}`);
      }

      catch {
        // Ignore.
      }

      console.log("\n");

      return new Response(body, {
        status: backendResponse.status,
        headers: {
          "Content-Type": contentType,
        },
      });
    }

    catch (err) {
      console.error("Failed reading backend response body:", err);

      return Response.json({ error: `Backend response ended prematurely: ${(err as Error).message}` }, { status: 502 });
    }
  }

  finally {
    try {
      await rm(dirname(audioPath), { recursive: true, force: true });
    }

    catch (err) {
      console.error("Failed to clean up temp WAV file:", err);
    }
  }
}

async function transcodeToWav(input: Uint8Array): Promise<{ audioPath: string; wavBytes: Uint8Array }> {
  const tempDir = await mkdtemp(join(tmpdir(), "openai-transcription-normalizer-"));
  const audioPath = join(tempDir, "audio.wav");

  const process = Bun.spawn(
    [
      "ffmpeg",
      "-hide_banner",
      "-loglevel", "error",
      "-y",
      "-i", "pipe:0",
      "-c:a", "pcm_s16le",
      "-f", "wav",
      audioPath,
    ],
    {
      stdin: "pipe",
      stdout: "ignore",
      stderr: "pipe",
    }
  );

  process.stdin.write(input);
  process.stdin.end();

  const [exitCode, stderr] = await Promise.all([
    process.exited,
    new Response(process.stderr).text(),
  ]);

  if (exitCode !== 0) {
    await rm(tempDir, { recursive: true, force: true });

    throw new Error(`ffmpeg failed with exit code ${exitCode}: ${stderr}`);
  }

  const wavBytes = new Uint8Array(await Bun.file(audioPath).arrayBuffer());

  console.log(`Saved converted WAV to ${audioPath} (${wavBytes.byteLength} bytes)`);

  return { audioPath, wavBytes };
}

Bun.serve({
  port: PORT,
  routes: {
    "/v1/audio/transcriptions": {
      POST: (req) => handleTranscription(req, "/v1/audio/transcriptions")
    }
  },

  fetch() {
    return new Response("Not found.", { status: 404 });
  },

  error(err) {
    console.error("Unhandled error:", err);

    return Response.json({ error: `An unexpected error occurred: ${err.message}` }, { status: 500 });
  },
});


if (!BACKEND_URL) {
  throw new Error("BACKEND_URL environment variable is required, e.g. http://audio-cpp:8080");
}

console.log(`openai-transcription-normalizer listening on :${PORT}, forwarding to ${BACKEND_URL}`);
