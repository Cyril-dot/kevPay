"use client";

import { useState, useRef } from "react";

/**
 * Upload a document.
 *
 * Shows a preview, because someone photographing an ID card with a phone
 * gets a blurry or half-cropped shot often enough that discovering it a
 * week later in a rejection email is a bad outcome for everyone.
 *
 * The file is read in the browser and posted as a data URL. Encryption
 * happens on the server, so nothing here is a security boundary; the
 * checks below are there to catch honest mistakes early.
 */
const MAX_BYTES = 8 * 1024 * 1024;

export function DocumentUpload({
  docType,
  label,
  hint,
  existing,
  onUploaded,
}: {
  docType: string;
  label: string;
  hint?: string;
  existing?: boolean;
  onUploaded: () => void;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(existing ?? false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function handle(file: File) {
    setError(null);

    if (file.size > MAX_BYTES) {
      setError(`That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 8 MB.`);
      return;
    }
    if (!/^image\/(jpeg|png|webp)$|^application\/pdf$/.test(file.type)) {
      setError("Use a JPEG, PNG, WebP or PDF.");
      return;
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read that file."));
      reader.readAsDataURL(file);
    });

    if (file.type.startsWith("image/")) setPreview(dataUrl);
    setBusy(true);

    try {
      const res = await fetch(`/api/v1/apply/documents`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ doc_type: docType, data: dataUrl, filename: file.name }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body?.error?.message ?? "Upload failed.");
        setBusy(false);
        return;
      }
      setDone(true);
      onUploaded();
    } catch {
      setError("Could not reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`rounded-3xl border-2 border-dashed p-4 sm:p-5 transition-colors ${
        dragging
          ? "border-[#D92D20] bg-[#f9fafb]"
          : done
            ? "border-[#D92D20] bg-[#f3f4f6]"
            : error
              ? "border-[#E5484D] bg-[#FDECEC]"
              : "border-[#e5e7eb] bg-white"
      }`}
      onDragOver={(e) => e.preventDefault()}
      onDragEnter={() => setDragging(true)}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) handle(file);
      }}
    >
      <div className="flex gap-4 items-start">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" className="w-20 h-20 sm:w-24 sm:h-24 shrink-0 object-cover rounded-2xl border border-[#e5e7eb]" />
        ) : (
          <div className="w-20 h-20 sm:w-24 sm:h-24 shrink-0 rounded-2xl bg-[#f9fafb] border border-[#e5e7eb] grid place-items-center type-mono text-[0.68rem] text-[#4b5563] text-center px-2">
            {done ? "uploaded" : "no file"}
          </div>
        )}

        <div className="flex-1 min-w-0">
          <p className="type-label text-[0.96rem] text-[#111827] flex items-center gap-2.5 flex-wrap">
            {label}
            {done && (
              <span className="inline-flex items-center gap-1.5 type-mono text-[0.66rem] px-2 py-1 rounded-full bg-white border border-[#d1d5db] text-[#15803D]">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4.5 12.5 L10 18 L19.5 6.5" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                On file
              </span>
            )}
          </p>
          {hint && <p className="text-[0.85rem] text-[#4b5563] mt-0.5">{hint}</p>}

          {error && (
            <p role="alert" className="text-[0.85rem] text-[#C62F35] bg-white border border-[#E5484D]/40 rounded-xl px-3 py-2 mt-2 break-words">{error}</p>
          )}

          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handle(file);
            }}
          />
          <div className="flex items-center gap-3 flex-wrap mt-3">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="type-label text-[0.88rem] min-h-[44px] px-5 py-2.5 rounded-full bg-white border-2 border-[#e5e7eb] hover:border-[#D92D20] cursor-pointer disabled:opacity-45 transition-colors"
            >
              {busy ? "Uploading" : done ? "Replace" : "Choose file"}
            </button>
            <span className="text-[0.8rem] text-[#4b5563] hidden sm:inline">or drag it here</span>
          </div>
        </div>
      </div>
    </div>
  );
}
