import { NextResponse } from "next/server";
import fs from "fs";
import ffmpegStatic from "ffmpeg-static";

export const runtime = "nodejs";

export async function GET() {
  const available = typeof ffmpegStatic === "string" && fs.existsSync(ffmpegStatic);
  return NextResponse.json({ available }, { status: available ? 200 : 500 });
}
