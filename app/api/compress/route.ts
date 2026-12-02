import { NextResponse } from "next/server";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import zlib from "zlib";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";

export const runtime = "nodejs";

const MAX_BYTES = 200 * 1024 * 1024; // 200 MB

const brotli = promisify(zlib.brotliCompress);
const zstd = promisify(zlib.zstdCompress);

type Mode = "quality" | "max";
type Result = { data: Buffer; name: string; type: string };

const TEXT_EXTS = new Set([
  ".txt", ".csv", ".tsv", ".md", ".json", ".xml", ".html", ".htm", ".css",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".svg", ".log", ".yaml", ".yml",
  ".ini", ".sql",
]);
const TEXT_TYPES = ["application/json", "application/xml", "application/javascript", "image/svg+xml"];

const X264_EXTS = new Set([".mp4", ".m4v", ".mov", ".mkv"]);

export async function POST(req: Request) {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) return tooLarge();

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) return tooLarge();

  const mode: Mode = form.get("mode") === "max" ? "max" : "quality";
  const input = Buffer.from(await file.arrayBuffer());
  const type = file.type || "application/octet-stream";
  const ext = path.extname(file.name).toLowerCase();

  try {
    let result: Result;

    if (isText(type, ext)) {
      const data = await brotli(input, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: mode === "max" ? 11 : 6 },
      });
      result = { data, name: `${file.name}.br`, type: "application/x-brotli" };
    } else if (type.startsWith("image/") && imageFormat(ext)) {
      result = { data: await compressImage(input, ext, mode), name: file.name, type };
    } else if (type.startsWith("video/") || type.startsWith("audio/")) {
      result = { data: await compressMedia(input, ext, type.startsWith("audio/"), mode), name: file.name, type };
    } else {
      const data = await zstd(input, {
        params: { [zlib.constants.ZSTD_c_compressionLevel]: mode === "max" ? 19 : 3 },
      });
      result = { data, name: `${file.name}.zst`, type: "application/zstd" };
    }

    // Never hand back something bigger than what was uploaded.
    const shrunk = result.data.length < input.length;
    if (!shrunk) result = { data: input, name: file.name, type };

    return new NextResponse(new Uint8Array(result.data), {
      headers: {
        "Content-Type": result.type,
        "Content-Disposition": contentDisposition(result.name),
        "X-Output-Filename": encodeURIComponent(result.name),
        "X-Original-Size": String(input.length),
        "X-Compressed": String(shrunk),
      },
    });
  } catch (error) {
    console.error("Compression failed:", error);
    return NextResponse.json({ error: "Compression failed" }, { status: 500 });
  }
}

function tooLarge() {
  return NextResponse.json(
    { error: `File too large (max ${MAX_BYTES / 1024 / 1024} MB)` },
    { status: 413 },
  );
}

function isText(type: string, ext: string) {
  return type.startsWith("text/") || TEXT_TYPES.includes(type) || TEXT_EXTS.has(ext);
}

const IMAGE_FORMATS: Record<string, "jpeg" | "png" | "webp" | "avif" | "gif"> = {
  ".jpg": "jpeg", ".jpeg": "jpeg", ".png": "png", ".webp": "webp", ".avif": "avif", ".gif": "gif",
};

function imageFormat(ext: string) {
  return IMAGE_FORMATS[ext];
}

async function compressImage(input: Buffer, ext: string, mode: Mode): Promise<Buffer> {
  const max = mode === "max";
  const format = imageFormat(ext);
  // animated: keep every frame of GIF/WebP; rotate(): bake in EXIF orientation before metadata is dropped
  const img = sharp(input, { animated: format === "gif" || format === "webp" }).rotate();

  switch (format) {
    case "jpeg": return img.jpeg({ quality: max ? 60 : 80, mozjpeg: true }).toBuffer();
    case "png": return img.png({ compressionLevel: 9, effort: 10, palette: max }).toBuffer();
    case "webp": return img.webp({ quality: max ? 55 : 80 }).toBuffer();
    case "avif": return img.avif({ quality: max ? 40 : 60 }).toBuffer();
    // sharp ≥0.35 rounds colours up to 2/4/16/256, so 16 is the only real step down from 256.
    case "gif": return img.gif({ effort: 10, colours: max ? 16 : 256 }).toBuffer();
    default: throw new Error(`Unsupported image format: ${ext}`);
  }
}

async function compressMedia(input: Buffer, ext: string, isAudio: boolean, mode: Mode): Promise<Buffer> {
  const max = mode === "max";
  // Unique dir per request so concurrent uploads can't overwrite each other.
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "compress-"));
  const inPath = path.join(dir, `in${ext}`);
  const outPath = path.join(dir, `out${ext}`);

  try {
    await fs.promises.writeFile(inPath, input);

    const opts: string[] = [];
    if (isAudio) {
      opts.push("-vn", "-b:a", max ? "64k" : "128k");
    } else if (X264_EXTS.has(ext)) {
      opts.push("-c:v", "libx264", "-crf", max ? "32" : "26", "-preset", "medium", "-c:a", "aac", "-b:a", "128k");
      if (ext !== ".mkv") opts.push("-movflags", "+faststart");
    } else if (ext === ".webm") {
      opts.push("-c:v", "libvpx-vp9", "-crf", max ? "42" : "34", "-b:v", "0", "-row-mt", "1", "-c:a", "libopus");
    }
    // Other containers: let ffmpeg pick its default encoders for that format.

    await runFfmpeg(["-hide_banner", "-loglevel", "error", "-y", "-i", inPath, ...opts, outPath]);
    return await fs.promises.readFile(outPath);
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error("ffmpeg binary not found"));
    // Arguments go straight to the binary (no shell), so filenames can't inject commands.
    const proc = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-4000)));
    proc.on("error", reject);
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`)),
    );
  });
}

function contentDisposition(name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
