import { el } from "../dom.js";

export async function renderPreview(container, documentRecord) {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
  container.append(el("h3", { text: "Preview" }));
  const contentUrl = `/api/v1/documents/${documentRecord.id}/content`;
  const downloadUrl = `${contentUrl}?download=1`;
  container.append(
    el("p", {}, [
      el("a", { href: downloadUrl, text: "Download" }),
    ]),
  );
  if (documentRecord.mimeType.startsWith("image/")) {
    container.append(
      el("img", {
        className: "document-preview-image",
        src: contentUrl,
        alt: documentRecord.title || documentRecord.originalFilename,
      }),
    );
    return;
  }
  if (documentRecord.mimeType === "application/pdf") {
    container.append(
      el("iframe", {
        className: "document-preview-frame",
        src: contentUrl,
        title: `Preview of ${documentRecord.title || documentRecord.originalFilename}`,
      }),
    );
    return;
  }
  if (documentRecord.mimeType === "text/plain") {
    const pre = el("pre", { className: "document-preview-text" });
    container.append(pre);
    try {
      const response = await fetch(contentUrl, { headers: { Accept: "text/plain" } });
      if (!response.ok) {
        throw new Error("Unable to load document text.");
      }
      pre.textContent = await response.text();
    } catch (error) {
      pre.textContent = error && error.message ? error.message : "Unable to load document text.";
    }
    return;
  }
  container.append(el("p", { className: "muted", text: "Preview is not available for this file type." }));
}
