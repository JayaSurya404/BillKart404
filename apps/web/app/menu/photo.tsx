import Image from "next/image";
import { useEffect, useRef, useState } from "react";

export function PhotoEditor({
  id,
  revision,
  current,
  title,
  close,
  save,
}: {
  id: string;
  revision: number;
  current?: string | null;
  title: string;
  close: () => void;
  save: (result: { revision: number; image_id: string | null }) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [file, setFile] = useState<File>();
  const [preview, show] = useState("");
  const [error, report] = useState("");
  const [busy, working] = useState(false);
  const shop = new URLSearchParams(location.search).get("shop");
  const path = "/photo?shop=" + encodeURIComponent(shop ?? "") + "&id=";
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);
  async function submit(remove: boolean) {
    if (busy || (!file && !remove)) return;
    if (remove && !window.confirm("Remove the saved photo for " + title + "?"))
      return;
    working(true);
    report("");
    try {
      const response = await fetch(
        path + id + "&revision=" + revision + (remove ? "&remove=1" : ""),
        {
          method: "POST",
          body: remove ? undefined : file,
          signal: AbortSignal.timeout(20000),
        },
      );
      if (response.status === 401) {
        location.replace("/login");
        return;
      }
      if (!response.ok) {
        report(
          response.status === 409
            ? "The product changed. Reload the menu before trying again."
            : response.status === 429
              ? "Wait a minute before trying again."
              : [413, 415, 422].includes(response.status)
                ? "Choose a smaller, valid static JPEG, PNG or WebP image."
                : "Could not save. Check your connection and owner access.",
        );
        return;
      }
      save(await response.json());
    } catch {
      report("Could not confirm the change. Reload the menu to check.");
    } finally {
      working(false);
    }
  }
  const src = file ? preview : current ? path + current : "";
  return (
    <dialog
      aria-labelledby="photoTitle"
      className="photoEditor"
      ref={dialog}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else close();
      }}
    >
      <h2 id="photoTitle">Photo for {title}</h2>
      {src && (
        <Image
          key={src}
          src={src}
          alt={file ? "Selected photo preview" : "Current product photo"}
          width={320}
          height={220}
          unoptimized
          onError={() =>
            report("Preview unavailable. Choose another photo or reload.")
          }
        />
      )}
      <label>
        {current ? "Replace photo" : "Choose photo"}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(e) => {
            const candidate = e.target.files?.[0];
            report("");
            show("");
            setFile(undefined);
            if (!candidate) return;
            if (
              candidate.size > 5242880 ||
              !["image/jpeg", "image/png", "image/webp"].includes(
                candidate.type,
              )
            ) {
              report("Choose a JPEG, PNG or WebP file up to 5 MiB.");
              e.target.value = "";
              return;
            }
            show(URL.createObjectURL(candidate));
            setFile(candidate);
          }}
        />
      </label>
      <p>
        Static JPEG, PNG or WebP · up to 5 MiB and 16 megapixels. Use a photo
        you have permission to share on the guest menu.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button
          className="primary"
          disabled={busy || !file}
          onClick={() => submit(false)}
        >
          {busy ? "Saving…" : "Save photo"}
        </button>
        {current && (
          <button disabled={busy} onClick={() => submit(true)}>
            Remove photo
          </button>
        )}
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
      </div>
    </dialog>
  );
}
