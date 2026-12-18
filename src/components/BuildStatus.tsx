import { Brain, FileSearch, ListChecks, Code2, Sparkles, Check, Loader2 } from "lucide-react";
import { useElapsedSeconds, formatElapsed } from "@/lib/elapsed";
import { RESUME_MARKER, cleanResumedStream } from "@/hooks/use-stream-parser";

type Phase = "thinking" | "reading" | "planning" | "writing" | "finishing" | "resuming";

interface PhaseInfo {
  phase: Phase;
  label: string;
  detail: string;
  filesDone: number;
}

const lastIndex = (s: string, needle: string) => s.lastIndexOf(needle);

/** Work out what the AI is doing right now from the raw (partial) XML stream. */
function detectPhase(rawWithMarkers: string): PhaseInfo {
  // Right after a resume marker, until the model starts talking again, we are reconnecting
  const markerAt = rawWithMarkers.lastIndexOf(RESUME_MARKER);
  if (markerAt >= 0 && !rawWithMarkers.slice(markerAt + RESUME_MARKER.length).trim()) {
    const done = (cleanResumedStream(rawWithMarkers).match(/<\/file>/g) || []).length;
    return { phase: "resuming", label: "Continuing", detail: "The AI paused early - picking up where it left off", filesDone: done };
  }
  const raw = cleanResumedStream(rawWithMarkers);
  const filesDone = (raw.match(/<\/file>/g) || []).length;
  const text = raw.trim();
  if (!text) {
    return { phase: "thinking", label: "Thinking", detail: "Understanding your request", filesDone };
  }

  const openFile = lastIndex(raw, "<file");
  const closeFile = lastIndex(raw, "</file>");
  if (openFile > closeFile) {
    const path = /<file\s+path="([^"]+)"/.exec(raw.slice(openFile))?.[1];
    return {
      phase: "writing",
      label: "Writing code",
      detail: path ? `Writing ${path.split("/").pop()}` : "Writing files",
      filesDone,
    };
  }

  const openTool = lastIndex(raw, "<tool");
  const closeTool = lastIndex(raw, "</tool>");
  const openMsg = lastIndex(raw, "<message");
  const closeMsg = lastIndex(raw, "</message>");
  const latest = Math.max(openFile, closeFile, openTool, closeTool, openMsg, closeMsg);

  if (latest === openTool || latest === closeTool) {
    const args = /<tool\s+args="([^"]+)"/.exec(raw.slice(openTool))?.[1];
    const names = args?.split(",").map((f) => f.trim().split("/").pop()).filter(Boolean) ?? [];
    return {
      phase: "reading",
      label: "Reading files",
      detail: names.length ? `Looking at ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3}` : ""}` : "Looking at your project",
      filesDone,
    };
  }

  if (filesDone > 0) {
    return { phase: "finishing", label: "Building", detail: "Preparing the next change", filesDone };
  }

  return { phase: "planning", label: "Planning", detail: "Deciding what to change", filesDone };
}

const STEPS: { key: Phase; label: string; icon: typeof Brain }[] = [
  { key: "thinking", label: "Think", icon: Brain },
  { key: "reading", label: "Read", icon: FileSearch },
  { key: "planning", label: "Plan", icon: ListChecks },
  { key: "writing", label: "Build", icon: Code2 },
];

const STEP_INDEX: Record<Phase, number> = { thinking: 0, reading: 1, planning: 2, writing: 3, finishing: 3, resuming: 3 };

export function BuildStatus({ raw, startedAt }: { raw: string; startedAt: number }) {
  const elapsed = useElapsedSeconds(startedAt);
  const info = detectPhase(raw);
  const activeStep = STEP_INDEX[info.phase];

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/10 via-background to-background p-4"
    >
      {/* moving shimmer so the card never looks frozen */}
      <div className="pointer-events-none absolute inset-0 -translate-x-full animate-[shimmer_2.2s_infinite] bg-gradient-to-r from-transparent via-primary/10 to-transparent" />

      <div className="relative flex items-center gap-3">
        <div className="relative h-9 w-9 shrink-0 rounded-lg bg-primary/15 flex items-center justify-center">
          <Sparkles className="w-4 h-4 text-primary animate-pulse" />
          <span className="absolute -inset-0.5 rounded-lg border border-primary/30 animate-ping opacity-30" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{info.label}</span>
            <span className="flex gap-0.5" aria-hidden>
              <span className="h-1 w-1 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]" />
              <span className="h-1 w-1 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]" />
              <span className="h-1 w-1 rounded-full bg-primary animate-bounce" />
            </span>
          </div>
          <p className="text-xs text-muted-foreground truncate">{info.detail}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-xs font-medium tabular-nums text-foreground/80">{formatElapsed(elapsed)}</p>
          {info.filesDone > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {info.filesDone} file{info.filesDone === 1 ? "" : "s"} written
            </p>
          )}
        </div>
      </div>

      <ol className="relative mt-3 flex items-center gap-1.5">
        {STEPS.map(({ key, label, icon: Icon }, i) => {
          const done = i < activeStep;
          const current = i === activeStep;
          return (
            <li key={key} className="flex flex-1 items-center gap-1.5 min-w-0">
              <span
                className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border transition-colors ${
                  done
                    ? "border-primary/30 bg-primary/15 text-primary"
                    : current
                    ? "border-primary/60 bg-primary/20 text-foreground"
                    : "border-border/50 text-muted-foreground/60"
                }`}
              >
                {done ? <Check className="w-3 h-3" /> : current ? <Loader2 className="w-3 h-3 animate-spin" /> : <Icon className="w-3 h-3" />}
                {label}
              </span>
              {i < STEPS.length - 1 && <span className={`h-px flex-1 ${done ? "bg-primary/40" : "bg-border/50"}`} />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
