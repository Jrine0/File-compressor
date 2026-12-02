import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep these out of the bundle so ffmpeg-static's binary path stays valid.
  serverExternalPackages: ["ffmpeg-static", "fluent-ffmpeg"],
  // A stray lockfile in a parent folder otherwise makes Next pick the wrong project root.
  turbopack: { root: __dirname },
};

export default nextConfig;
