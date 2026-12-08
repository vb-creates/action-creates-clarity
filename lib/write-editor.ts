type EditorVersion = { text: string; requestId: string };

export function editorVersion(
  draft: EditorVersion,
  buffer: EditorVersion | null,
  sample: EditorVersion | null,
): EditorVersion {
  // Blank text entered before a sample arrived is not a clear of that sample.
  // Keep all other edits, including clears of a specific generated version.
  if (buffer && (!sample?.text || buffer.text !== "" || buffer.requestId !== "")) return buffer;
  return sample?.text ? sample : draft;
}
