"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, UploadIcon } from "./Icons";

export function TagPhotoUpload({
  transferId,
  photos,
}: {
  transferId: string;
  photos: { id: string; original_filename: string; mime_type: string }[];
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function upload(file: File | undefined) {
    if (!file) {
      setError("Choose a photo of the temporary tag first.");
      return;
    }
    setUploading(true);
    setError(null);
    setSuccess(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(`/api/transfers/${transferId}/tag-photo`, { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Upload failed.");
        return;
      }
      if (fileRef.current) fileRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
      setSuccess("Temporary tag photo uploaded.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`tag-photo-camera-${transferId}`} className="label">
            Take a photo of the temporary tag
          </label>
          <input
            ref={cameraRef}
            id={`tag-photo-camera-${transferId}`}
            type="file"
            accept="image/*"
            capture="environment"
            className="input min-h-[44px] py-2"
            onChange={(event) => void upload(event.target.files?.[0])}
            disabled={uploading}
          />
        </div>
        <div>
          <label htmlFor={`tag-photo-file-${transferId}`} className="label">
            Or choose a photo file
          </label>
          <input
            ref={fileRef}
            id={`tag-photo-file-${transferId}`}
            type="file"
            accept="image/jpeg,image/png,image/heic,image/heif,image/*"
            className="input min-h-[44px] py-2"
            onChange={(event) => void upload(event.target.files?.[0])}
            disabled={uploading}
          />
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {uploading ? "Uploading…" : "Optional. JPG, PNG or HEIC up to 25 MB. The photo is stored with this title record."}
      </p>
      {error ? (
        <div role="alert" className="mt-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {success ? (
        <p role="status" className="mt-2 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <UploadIcon className="h-4 w-4" /> {success}
        </p>
      ) : null}

      {photos.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          {photos.map((photo) => (
            <a
              key={photo.id}
              href={`/api/attachments/${photo.id}/file`}
              target="_blank"
              rel="noreferrer"
              className="block overflow-hidden rounded-xl border border-slate-200 bg-white hover:border-brand-300"
            >
              {photo.mime_type.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/attachments/${photo.id}/file`}
                  alt={photo.original_filename}
                  className="h-36 w-full bg-slate-100 object-cover"
                />
              ) : null}
              <span className="block break-words px-3 py-2 text-xs font-semibold text-brand-700">
                {photo.original_filename}
              </span>
            </a>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-slate-500">No temporary tag photo has been uploaded yet.</p>
      )}
    </div>
  );
}
