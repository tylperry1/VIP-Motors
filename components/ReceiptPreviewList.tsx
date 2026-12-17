import { DownloadIcon, EyeIcon, FileIcon } from "./Icons";
import { fileKind, formatBytes, formatDate } from "@/lib/format";

export type ReceiptMeta = {
  id: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  created_at: string;
  category?: string | null;
  uploaded_by_name?: string | null;
};

function isPreviewImage(mimeType: string): boolean {
  return mimeType === "image/jpeg" || mimeType === "image/png";
}

export function ReceiptFileActions({
  receipt,
  compact = false,
}: {
  receipt: ReceiptMeta;
  compact?: boolean;
}) {
  const href = `/api/attachments/${receipt.id}/file`;
  const kind = fileKind(receipt.mime_type);
  return (
    <span className="inline-flex items-center gap-1">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={compact ? "icon-button" : "btn-secondary px-2.5 py-1.5 text-xs"}
        aria-label={`Open ${receipt.original_filename}`}
        title={kind === "PDF" ? "Open PDF" : "Open receipt"}
      >
        <EyeIcon className="h-4 w-4" />
        {compact ? null : kind === "PDF" ? "Open PDF" : "Open"}
      </a>
      <a
        href={`${href}?download=1`}
        className={compact ? "icon-button" : "btn-secondary px-2.5 py-1.5 text-xs"}
        aria-label={`Download ${receipt.original_filename}`}
        title="Download"
      >
        <DownloadIcon className="h-4 w-4" />
        {compact ? null : "Download"}
      </a>
    </span>
  );
}

export function ReceiptPreviewCard({ receipt }: { receipt: ReceiptMeta }) {
  const href = `/api/attachments/${receipt.id}/file`;
  const kind = fileKind(receipt.mime_type);
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex min-h-[96px] items-center justify-center bg-slate-50 p-2">
        {isPreviewImage(receipt.mime_type) ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="block">
            {/* Authenticated file route; no public storage URL. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={href}
              alt={`Receipt preview: ${receipt.original_filename}`}
              loading="lazy"
              className="max-h-36 w-auto rounded object-contain"
            />
          </a>
        ) : (
          <div className="flex flex-col items-center gap-1 text-slate-500">
            <FileIcon className="h-8 w-8" />
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              {kind === "PDF" ? "PDF document" : kind === "HEIC" ? "HEIC image" : "Attachment"}
            </span>
          </div>
        )}
      </div>
      <div className="space-y-1.5 border-t border-slate-100 p-2.5">
        <p className="truncate text-xs font-semibold text-slate-800" title={receipt.original_filename}>
          {receipt.original_filename}
        </p>
        <p className="text-[11px] text-slate-500">
          {kind} · {formatBytes(receipt.file_size)} · {formatDate(receipt.created_at)}
          {receipt.uploaded_by_name ? ` · ${receipt.uploaded_by_name}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <ReceiptFileActions receipt={receipt} />
        </div>
      </div>
    </div>
  );
}

export function ReceiptList({ receipts }: { receipts: ReceiptMeta[] }) {
  if (receipts.length === 0) {
    return <p className="text-xs text-slate-500">No receipt attached.</p>;
  }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {receipts.map((receipt) => (
        <ReceiptPreviewCard key={receipt.id} receipt={receipt} />
      ))}
    </div>
  );
}

export function ReceiptLinks({ receipts }: { receipts: ReceiptMeta[] }) {
  if (receipts.length === 0) {
    return <span className="text-xs text-slate-500">No receipt</span>;
  }
  return (
    <div className="flex flex-col gap-1">
      {receipts.map((receipt) => (
        <div key={receipt.id} className="flex items-center gap-1.5 text-xs">
          <span className="max-w-[140px] truncate text-slate-600" title={receipt.original_filename}>
            {receipt.original_filename}
          </span>
          <ReceiptFileActions receipt={receipt} compact />
        </div>
      ))}
    </div>
  );
}
