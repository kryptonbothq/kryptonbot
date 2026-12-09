import { useEffect, useRef } from "react";

export type PendingAttachmentPreview = {
  previewUrl?: string;
};

export function isFileDrag(dataTransfer: Pick<DataTransfer, "types" | "items"> | null): boolean {
  if (!dataTransfer) return false;
  return (
    Array.from(dataTransfer.types).includes("Files") ||
    Array.from(dataTransfer.items).some((item) => item.kind === "file")
  );
}

/**
 * Files on the clipboard. Some Android browsers (and image keyboards that
 * commit content) fill `items` but leave `files` empty, so fall back to the
 * file-kind items that really resolve to a File.
 */
export function pastedFiles(
  clipboardData: Pick<DataTransfer, "files" | "items"> | null | undefined,
): File[] {
  if (!clipboardData) return [];
  if ((clipboardData.files?.length ?? 0) > 0) return Array.from(clipboardData.files);
  return Array.from(clipboardData.items ?? []).flatMap((item) => {
    const file = item.kind === "file" ? item.getAsFile?.() : null;
    return file ? [file] : [];
  });
}

export function isFilePaste(
  clipboardData: Pick<DataTransfer, "files" | "items"> | null | undefined,
): boolean {
  // Items that resolve to no File must not intercept native text paste.
  return pastedFiles(clipboardData).length > 0;
}

export function revokePendingAttachmentPreviews(
  attachments: readonly PendingAttachmentPreview[],
): void {
  for (const attachment of attachments) {
    if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
  }
}

/** Release the latest previews when the shell leaves, including space remounts. */
export function usePendingAttachmentPreviewCleanup(
  attachments: readonly PendingAttachmentPreview[],
): void {
  const latest = useRef(attachments);
  latest.current = attachments;
  useEffect(() => () => revokePendingAttachmentPreviews(latest.current), []);
}
