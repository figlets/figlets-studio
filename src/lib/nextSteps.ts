// The agent ends a reply with "Next steps:" and a bullet list of requests (see the NEXT STEPS format in
// prompt.ts). The chat shows those as buttons that send the request.

const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.*\S)\s*$/;

/** "Next steps:", "**Next steps**", "### Next steps", "Possible next steps:", "Ideas for next steps:"… */
function isHeading(line: string): boolean {
  const t = line.replace(/[#*_:]/g, "").trim().toLowerCase();
  return t.length <= 40 && /\bnext\b/.test(t) && !ITEM.test(line);
}

/** A list item as a request to send: without markdown emphasis or code marks. */
function plain(item: string): string {
  return item.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/^["“](.*)["”]$/, "$1").trim();
}

/**
 * Split a reply into its text and the next steps listed at its end. The list must end the reply, apart
 * from one short closing line ("Let me know which…"), returned as `after`; a "next" heading earlier in a
 * reply stays text.
 */
export function splitNextSteps(text: string): { body: string; steps: string[]; after: string } {
  const lines = text.replace(/\s+$/, "").split("\n");
  for (let h = lines.length - 2; h >= 0; h--) {
    if (!isHeading(lines[h])) continue;
    let end = h + 1;
    const steps: string[] = [];
    for (; end < lines.length; end++) {
      const m = ITEM.exec(lines[end]);
      if (m) steps.push(plain(m[1]));
      else if (lines[end].trim()) break;
    }
    const after = lines.slice(end).join("\n").trim();
    if (!steps.length || after.length > 200 || after.includes("\n\n")) break;
    return { body: lines.slice(0, h).join("\n").replace(/\s+$/, ""), steps: steps.filter(Boolean), after };
  }
  return { body: text, steps: [], after: "" };
}
