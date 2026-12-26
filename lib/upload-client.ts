export type UploadWithProgressResult<T = Record<string, unknown>> = {
  status: number;
  ok: boolean;
  data: T;
};

/** Uploads a document with real progress events. Falls back to fetch-like errors. */
export function uploadDocumentWithProgress<T = Record<string, unknown>>(
  url: string,
  form: FormData,
  onProgress?: (percent: number) => void,
  method: "POST" | "PATCH" = "POST",
): Promise<UploadWithProgressResult<T>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.responseType = "text";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onerror = () => reject(new Error("Network error. Please try again."));
    xhr.onload = () => {
      let data: T = {} as T;
      try {
        data = xhr.responseText ? (JSON.parse(xhr.responseText) as T) : ({} as T);
      } catch {
        data = {} as T;
      }
      resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, data });
    };
    xhr.send(form);
  });
}
