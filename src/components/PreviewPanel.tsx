import { useState, useEffect, useRef, useCallback } from "react";
import { Play, Loader2, ExternalLink, RefreshCw, Globe, Box, Package, Zap, Check, PowerOff, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, previewUrlKey, LEGACY_PREVIEW_URL_KEY } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { useElapsedSeconds, formatElapsed } from "@/lib/elapsed";

import { RuntimeErrorAlert, RuntimeError } from "@/components/RuntimeErrorAlert";

interface PreviewPanelProps {
  projectId: string;
  runtimeError: RuntimeError | null;
  onDismiss: () => void;
  onFix: (error: RuntimeError) => void;
  /** True while the AI is generating changes for this project */
  isBuilding?: boolean;
}

/**
 * idle      - never deployed (or stored URL belongs to nothing)
 * deploying - POST /deploy in flight (claiming a runner, syncing files)
 * starting  - URL known, dev server not answering yet (npm install / vite boot)
 * ready     - dev server answers 200, iframe shown
 * stopped   - stored URL has no live runner anymore
 */
type PreviewStatus = "idle" | "deploying" | "starting" | "ready" | "stopped";

const POLL_INTERVAL_MS = 3000;
const PROBE_TIMEOUT_MS = 8000;

type ProbeResult = "ready" | "starting" | "stopped";

async function probePreview(url: string): Promise<ProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (res.ok) return "ready";
    if (res.status === 404) return "stopped"; // proxy has no route for this project
    return "starting"; // 502: runner exists, dev server not up yet
  } catch {
    return "starting"; // timeout / network hiccup while the runner boots
  } finally {
    clearTimeout(timer);
  }
}

function readStoredUrl(projectId: string): string | null {
  try {
    localStorage.removeItem(LEGACY_PREVIEW_URL_KEY); // old global key leaked previews across projects
    const url = localStorage.getItem(previewUrlKey(projectId));
    // Guard against anything that doesn't belong to this project
    return url && url.includes(`project-${projectId}.`) ? url : null;
  } catch {
    return null;
  }
}

export function PreviewPanel({ projectId, runtimeError, onDismiss, onFix, isBuilding }: PreviewPanelProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(() => readStoredUrl(projectId));
  const [status, setStatus] = useState<PreviewStatus>(() => (readStoredUrl(projectId) ? "starting" : "idle"));
  const [startedAt, setStartedAt] = useState<number>(() => Date.now());
  const [iframeKey, setIframeKey] = useState(0);
  const { toast } = useToast();
  const wasBuilding = useRef(false);

  // Persist per project
  useEffect(() => {
    try {
      if (previewUrl) localStorage.setItem(previewUrlKey(projectId), previewUrl);
    } catch { /* storage unavailable */ }
  }, [previewUrl, projectId]);

  // Poll until the dev server answers
  useEffect(() => {
    if (status !== "starting" || !previewUrl) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = async () => {
      const result = await probePreview(previewUrl);
      if (cancelled) return;
      if (result === "ready") {
        setStatus("ready");
      } else if (result === "stopped") {
        setStatus("stopped");
      } else {
        timer = setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    tick();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [status, previewUrl]);

  // When the AI finishes a generation, reload the iframe so the latest code is shown
  useEffect(() => {
    if (wasBuilding.current && !isBuilding && status === "ready") {
      const t = setTimeout(() => setIframeKey((k) => k + 1), 2500); // give file sync + HMR a moment
      wasBuilding.current = false;
      return () => clearTimeout(t);
    }
    wasBuilding.current = !!isBuilding;
  }, [isBuilding, status]);

  const handleDeploy = useCallback(async () => {
    setStatus("deploying");
    setStartedAt(Date.now());
    try {
      const response = await api.deploy(projectId);
      setPreviewUrl(response.previewUrl);
      setStatus("starting");
    } catch (error) {
      setStatus(previewUrl ? "stopped" : "idle");
      toast({
        title: "Deployment failed",
        description: error instanceof Error ? error.message : "Something went wrong",
        variant: "destructive",
      });
    }
  }, [projectId, previewUrl, toast]);

  const handleRefresh = () => {
    if (status === "ready") setIframeKey((k) => k + 1);
    else if (previewUrl) setStatus("starting");
  };

  const busy = status === "deploying" || status === "starting";

  return (
    <div className="flex flex-col h-full bg-background">
      {/* URL Bar */}
      <div className="h-12 shrink-0 flex items-center gap-2 px-3 border-b border-border/50 bg-panel">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={handleRefresh}
            disabled={!previewUrl}
            aria-label="Reload preview"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div className="flex-1 flex items-center h-8 px-3 rounded-md bg-muted/50 text-sm text-muted-foreground min-w-0">
          <StatusDot status={status} />
          <span className="truncate">{previewUrl || "Click 'Run Preview' to deploy"}</span>
        </div>

        <div className="flex items-center gap-1">
          {previewUrl && status === "ready" && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => window.open(previewUrl, "_blank")}
              aria-label="Open preview in new tab"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </Button>
          )}
          <Button
            onClick={handleDeploy}
            disabled={busy}
            size="sm"
            className="h-7 px-3 bg-primary hover:bg-primary/90 text-xs font-medium"
          >
            {busy ? (
              <>
                <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                {status === "deploying" ? "Deploying" : "Starting"}
              </>
            ) : (
              <>
                <Play className="w-3 h-3 mr-1.5" />
                Run Preview
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Preview Area */}
      <div className="relative flex-1 bg-[#1a1a1a] overflow-hidden">
        {status === "ready" && previewUrl ? (
          <iframe
            key={iframeKey}
            src={previewUrl}
            className="w-full h-full border-0"
            title="Preview"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        ) : busy ? (
          <StartingScreen phase={status} startedAt={startedAt} />
        ) : status === "stopped" ? (
          <EmptyScreen
            icon={<PowerOff className="w-8 h-8 text-muted-foreground/60" />}
            title="Preview is not running"
            subtitle="Click Run Preview to start it again."
          />
        ) : (
          <EmptyScreen
            icon={<Globe className="w-8 h-8 text-muted-foreground/50" />}
            title="No preview yet"
            subtitle="Click Run Preview to see this project live."
          />
        )}

        {/* AI is changing the code - keep the user informed on top of the preview */}
        {isBuilding && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full border border-primary/30 bg-background/90 backdrop-blur px-3.5 py-1.5 text-xs font-medium text-foreground shadow-lg animate-in fade-in slide-in-from-top-2 duration-300">
            <Sparkles className="w-3.5 h-3.5 text-primary animate-pulse" />
            AI is updating your app…
          </div>
        )}
      </div>

      {/* Error Alert Overlay - Inside the Preview Panel */}
      <RuntimeErrorAlert error={runtimeError} onDismiss={onDismiss} onFix={onFix} />
    </div>
  );
}

function StatusDot({ status }: { status: PreviewStatus }) {
  const color =
    status === "ready" ? "bg-emerald-500" :
    status === "stopped" ? "bg-muted-foreground/50" :
    status === "idle" ? "bg-muted-foreground/30" : "bg-amber-400 animate-pulse";
  return <span className={`mr-2 h-2 w-2 shrink-0 rounded-full ${color}`} aria-hidden />;
}

function EmptyScreen({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center p-8">
      <div className="w-16 h-16 rounded-xl bg-muted/20 flex items-center justify-center mb-4">{icon}</div>
      <p className="text-sm font-medium text-foreground/80">{title}</p>
      <p className="text-xs text-muted-foreground mt-1">{subtitle}</p>
    </div>
  );
}

const START_STEPS = [
  { icon: Box, label: "Starting a container" },
  { icon: Package, label: "Installing dependencies" },
  { icon: Zap, label: "Booting the dev server" },
];

function StartingScreen({ phase, startedAt }: { phase: PreviewStatus; startedAt: number }) {
  const elapsed = useElapsedSeconds(startedAt);
  // We can't observe the runner directly, so estimate the step from the phase and time spent
  const active = phase === "deploying" ? 0 : elapsed < 150 ? 1 : 2;

  return (
    <div className="flex flex-col items-center justify-center h-full p-8">
      <div className="w-full max-w-sm rounded-2xl border border-border/40 bg-card/60 p-6 shadow-xl">
        <div className="flex items-center gap-3 mb-5">
          <div className="relative h-9 w-9 rounded-xl bg-primary/15 flex items-center justify-center">
            <Loader2 className="w-4 h-4 text-primary animate-spin" />
          </div>
          <div>
            <p className="text-sm font-semibold">Starting preview</p>
            <p className="text-xs text-muted-foreground tabular-nums">{formatElapsed(elapsed)} elapsed</p>
          </div>
        </div>

        <ol className="space-y-3">
          {START_STEPS.map(({ icon: Icon, label }, i) => {
            const done = i < active;
            const current = i === active;
            return (
              <li key={label} className={`flex items-center gap-3 text-sm transition-opacity ${i > active ? "opacity-40" : ""}`}>
                <span
                  className={`h-6 w-6 rounded-full flex items-center justify-center border ${
                    done ? "bg-primary/20 border-primary/40 text-primary" :
                    current ? "border-primary/60 text-primary" : "border-border text-muted-foreground"
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : current ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
                </span>
                <span className={current ? "text-foreground" : "text-muted-foreground"}>{label}</span>
              </li>
            );
          })}
        </ol>

        <p className="mt-5 text-xs text-muted-foreground leading-relaxed">
          The first start of a project installs packages and can take a few minutes. After that, changes appear in seconds.
        </p>
      </div>
    </div>
  );
}
