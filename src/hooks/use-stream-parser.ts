import { useMemo } from 'react';
import { ChatEvent, ChatEventType } from '@/lib/types';

// Regex to capture the three specific tags we support
// Matches: <tag attributes>content</tag>
// Note: This regex is designed to be lenient for streaming (doesn't require strict closing for the last item)
const PARSE_REGEX = /<(tool|message|file)(?:[^>]*)>([\s\S]*?)(?:<\/\1>|$)/gi;
const ATTR_REGEX = /(?:path|args)="([^"]+)"/i;

/** Sent by the backend before it resumes an interrupted generation. */
export const RESUME_MARKER = "<!--resume-->";

/**
 * The text before each resume marker may end mid-file / mid-message (the model connection dropped).
 * The backend discards that partial file, so do the same here: never show a half-written file as "Edited".
 */
/** Drop an unterminated trailing <file> and close an unterminated <message>/<tool>. */
export function closeOpenTags(part: string): string {
  let text = part;
  const openFile = text.lastIndexOf("<file");
  if (openFile > text.lastIndexOf("</file>")) text = text.slice(0, openFile);
  if (text.lastIndexOf("<message") > text.lastIndexOf("</message>")) text += "</message>";
  if (text.lastIndexOf("<tool") > text.lastIndexOf("</tool>")) text += "</tool>";
  return text;
}

export function cleanResumedStream(raw: string): string {
  if (!raw.includes(RESUME_MARKER)) return raw;
  const parts = raw.split(RESUME_MARKER);
  const cleaned = parts.slice(0, -1).map(closeOpenTags);
  return [...cleaned, parts[parts.length - 1]].join("");
}

export const useStreamParser = (rawBuffer: string) => {
  return useMemo(() => {
    const streamBuffer = cleanResumedStream(rawBuffer);
    const events: ChatEvent[] = [];
    let match: RegExpExecArray | [any, any, any];
    
    // Reset regex index
    PARSE_REGEX.lastIndex = 0;

    while ((match = PARSE_REGEX.exec(streamBuffer)) !== null) {
      const [fullMatch, tagName, content] = match;
      const typeStr = tagName.toLowerCase();
      
      // Extract attributes from the opening tag part of the match (we need to re-match the opening tag)
      // This is a simplified extraction. In production, you might want a more robust attribute parser.
      const openTagMatch = streamBuffer.substring(match.index, match.index + fullMatch.indexOf('>') + 1); 
      const attrMatch = ATTR_REGEX.exec(openTagMatch);
      const attrValue = attrMatch ? attrMatch[1] : undefined;

      let type: ChatEventType = ChatEventType.MESSAGE;
      let filePath: string | undefined;
      let metadata: string | undefined;

      if (typeStr === 'tool') {
        type = ChatEventType.TOOL_LOG;
        metadata = attrValue;
      } else if (typeStr === 'file') {
        type = ChatEventType.FILE_EDIT;
        filePath = attrValue;
      }

      events.push({
        type,
        content: content.trim(),
        filePath,
        metadata
      });
    }

    return events;
  }, [rawBuffer]);
};