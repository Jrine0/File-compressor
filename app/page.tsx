"use client";
import { useEffect, useRef, useState } from "react";

const MAX_BYTES = 200 * 1024 * 1024; // keep in sync with app/api/compress/route.ts
const HISTORY_LIMIT = 10;

type Result = {
  url: string;
  name: string;
  originalName: string;
  originalSize: number;
  size: number;
  shrunk: boolean;
};

const formatSize = (size: number) =>
  size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(2)} MB` : `${(size / 1024).toFixed(2)} KB`;

const isArchive = (name: string) => name.endsWith(".zst") || name.endsWith(".br");

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [history, setHistory] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [mode, setMode] = useState<"quality" | "max">("quality");
  const inputRef = useRef<HTMLInputElement>(null);

  // Free every blob URL when the page goes away.
  const historyRef = useRef(history);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);
  useEffect(() => () => historyRef.current.forEach((r) => URL.revokeObjectURL(r.url)), []);

  const pickFile = (f: File | null) => {
    setFile(f);
    setResult(null);
    setError(f && f.size > MAX_BYTES ? `File is too large (max ${formatSize(MAX_BYTES)}).` : null);
  };

  const handleCompress = async () => {
    if (!file || file.size > MAX_BYTES) return;
    setLoading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mode", mode);

      const res = await fetch("/api/compress", { method: "POST", body: formData });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `Compression failed (${res.status})`);
      }

      const blob = await res.blob();
      const next: Result = {
        url: URL.createObjectURL(blob),
        name: decodeURIComponent(res.headers.get("X-Output-Filename") || file.name),
        originalName: file.name,
        originalSize: file.size,
        size: blob.size,
        shrunk: res.headers.get("X-Compressed") === "true",
      };

      setResult(next);
      setHistory((prev) => {
        const all = [next, ...prev];
        all.slice(HISTORY_LIMIT).forEach((r) => URL.revokeObjectURL(r.url));
        return all.slice(0, HISTORY_LIMIT);
      });
    } catch (e) {
      setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Could not reach the server.");
    } finally {
      setLoading(false);
    }
  };

  const handleClear = () => {
    pickFile(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <main className="min-h-screen bg-gray-950 text-white p-4 sm:p-6 flex flex-col items-center pb-32">
      <div
        className={`w-full max-w-6xl flex-grow flex flex-col gap-8 ${
          file ? "md:flex-row" : "items-center justify-center"
        }`}
      >
        <div className={`flex flex-col items-center w-full ${file ? "md:w-1/2" : ""}`}>
          {/* Dropzone: a <label> so click and keyboard (via the focusable input) both open the picker */}
          <label
            className={`flex flex-col items-center justify-center bg-gray-800 rounded-lg p-6 w-full border-4 border-dashed cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-blue-400 ${
              file ? "h-64 md:h-80" : "h-72 md:h-96"
            } ${dragging ? "border-blue-400 bg-gray-700" : "border-gray-600"}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) pickFile(dropped);
            }}
          >
            <span className="text-xl text-center break-all">{file ? file.name : "Drag & Drop File Here"}</span>
            <span className="text-sm text-gray-400 mt-2">or click to select a file</span>
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              onChange={(e) => pickFile(e.target.files?.[0] || null)}
            />
          </label>

          <fieldset className="flex flex-wrap justify-center items-center gap-4 mt-4">
            <legend className="sr-only">Compression mode</legend>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="compressionMode"
                checked={mode === "quality"}
                onChange={() => setMode("quality")}
                className="accent-green-500"
              />
              High Quality
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="compressionMode"
                checked={mode === "max"}
                onChange={() => setMode("max")}
                className="accent-red-500"
              />
              Maximum Compression
            </label>
          </fieldset>

          {file && (
            <button
              onClick={handleCompress}
              disabled={loading || file.size > MAX_BYTES}
              className="mt-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed py-2 px-6 rounded"
            >
              {loading ? "Compressing..." : "Compress File"}
            </button>
          )}

          {error && (
            <p role="alert" className="mt-4 text-red-400 text-sm text-center">
              {error}
            </p>
          )}

          {result && (
            <div className="mt-4 w-full bg-gray-900 rounded-lg p-4 text-sm text-center space-y-2">
              {result.shrunk ? (
                <p>
                  {formatSize(result.originalSize)} → <strong>{formatSize(result.size)}</strong>{" "}
                  <span className="text-green-400">
                    ({Math.round((1 - result.size / result.originalSize) * 100)}% smaller)
                  </span>
                </p>
              ) : (
                <p className="text-yellow-300">
                  This file is already well compressed — compressing it again wouldn&apos;t make it smaller.
                </p>
              )}
              {result.shrunk && isArchive(result.name) && (
                <p className="text-gray-400">
                  Saved as a <code>{result.name.split(".").pop()}</code> archive — open it with 7-Zip or a similar tool
                  to get the original file back.
                </p>
              )}
              <a
                href={result.url}
                download={result.name}
                className="inline-block bg-blue-600 hover:bg-blue-500 py-2 px-6 rounded"
              >
                Download {result.name}
              </a>
            </div>
          )}
        </div>

        {file && (
          <div className="w-full md:w-1/2 bg-gray-900 p-6 rounded-lg">
            <div className="flex justify-between items-center mb-4 gap-4">
              <h2 className="text-2xl font-semibold">File Info</h2>
              <button onClick={handleClear} className="text-sm bg-red-600 hover:bg-red-500 px-3 py-1 rounded">
                Clear
              </button>
            </div>
            <dl className="space-y-3 text-sm text-gray-300">
              <div className="break-all"><dt className="inline font-bold">File Name:</dt> <dd className="inline">{file.name}</dd></div>
              <div><dt className="inline font-bold">File Type:</dt> <dd className="inline">{file.type || "Unknown Type"}</dd></div>
              <div><dt className="inline font-bold">File Size:</dt> <dd className="inline">{formatSize(file.size)}</dd></div>
              <div>
                <dt className="inline font-bold">Last Modified:</dt>{" "}
                <dd className="inline">{file.lastModified ? new Date(file.lastModified).toLocaleString() : "N/A"}</dd>
              </div>
            </dl>
          </div>
        )}
      </div>

      {history.length > 0 && (
        <div className="w-full max-w-6xl mt-12">
          <h2 className="text-xl font-semibold mb-4">Previously Compressed Files</h2>
          <div className="flex gap-4 overflow-x-auto pb-2">
            {history.map((item) => (
              <a
                key={item.url}
                href={item.url}
                download={item.name}
                className="min-w-[200px] bg-gray-800 p-4 rounded hover:bg-gray-700 transition-colors"
              >
                <div className="text-sm font-medium truncate">{item.name}</div>
                <div className="text-xs text-gray-400 mt-1">
                  {formatSize(item.originalSize)} → {formatSize(item.size)}
                </div>
              </a>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
