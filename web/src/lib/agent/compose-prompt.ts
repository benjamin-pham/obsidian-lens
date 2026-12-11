/** Compose untrusted attachment data separately from references and the typed question. */
export function composePrompt(p: {
  mentionBlock: string;
  texts: { name: string; text: string }[];
  message: string;
}): string {
  const blocks = p.texts.map(({ name, text }) => {
    const label = name.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const content = text.replace(/<\/attachment/gi, match => `&lt;${match.slice(1)}`);
    return `<attachment name="${label}">\n${content}\n</attachment>`;
  });
  return [p.mentionBlock, ...blocks, p.message].filter(part => part !== "").join("\n\n");
}
