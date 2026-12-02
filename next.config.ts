import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep ffmpeg-static out of the bundle so its binary path stays valid...
  serverExternalPackages: ["ffmpeg-static"],
  // ...and make sure the binary itself ships with the serverless functions that run it.
  outputFileTracingIncludes: {
    "/api/compress": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/test-ffmpeg": ["./node_modules/ffmpeg-static/ffmpeg*"],
  },
  // A stray lockfile in a parent folder otherwise makes Next pick the wrong project root.
  turbopack: { root: __dirname },
};

export default nextConfig;
