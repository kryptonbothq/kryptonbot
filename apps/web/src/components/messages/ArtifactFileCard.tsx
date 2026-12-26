// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import { ChatMarkdown } from "@krypton/chat-ui/web";
import { artifactPreviewKind, isAttachmentAudioMimeType } from "@krypton/contracts";
import { fileSizeParts } from "@krypton/core";
import { bestEffort } from "@krypton/logging/best-effort";
import {
  Button,
  CopyTextFallback,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Spinner,
} from "@krypton/ui-web";
import { i18n } from "@lingui/core";
import { ph, t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Check, Code2, Copy, Download, FileText, Maximize2, Play, X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { Suspense, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { speechRate } from "../../lib/calls/speech-rate-preference";
import { useCopyText } from "../../lib/copy-text";
import type { ArtifactTarget } from "../../lib/pages/artifact-open";
import {
  downloadArtifact,
  downloadArtifactBytes,
  downloadArtifactUrl,
  fetchArtifactBytes,
} from "../../lib/pages/artifact-open";
import { AttachmentPlaybackPausedContext } from "../../lib/pages/attachment-playback-context";
import { selectFilePreviewContents } from "../../lib/pages/file-preview-selection";
import { useObjectUrl } from "../../lib/pages/use-object-url";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { errorText } from "../../lib/query/user-error";
import { useNearViewport } from "../../lib/use-near-viewport";
import { BuiCard } from "../ai/primitives";
import { SpeechRateButton } from "../call/SpeechRateButton";
import { IconTooltip } from "../IconTooltip";
import { Notice } from "../Notice";
import { PdfViewer } from "./PdfViewer";
import { SandboxedHtmlViewer } from "./SandboxedHtmlViewer";

const TextArtifactPreview = lazyComponent(() =>
  import("./TextArtifactPreview").then((module) => module.TextArtifactPreview),
);

type ArtifactFileCardProps = {
  target: ArtifactTarget;
  artifactId: string;
  name: string;
  mimeType: string;
  size: number;
};

// Krypton fork: inline playback covers WebM and QuickTime as well as MP4.
const VIDEO_MIME_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);

function isTextPreview(mimeType: string) {
  const kind = artifactPreviewKind(mimeType);
  return kind === "markdown" || kind === "html" || kind === "text";
}

function isPreviewable(mimeType: string) {
  return (
    isTextPreview(mimeType) ||
    artifactPreviewKind(mimeType) === "pdf" ||
    VIDEO_MIME_TYPES.has(mimeType)
  );
}

export function ArtifactFileCard(props: ArtifactFileCardProps) {
  const { t } = useLingui();
  const previewable = isPreviewable(props.mimeType);
  const previewButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // Inline video outcome, keyed by artifact so a new artifact starts fresh.
  const [video, setVideo] = useState<InlineVideoState>(null);
  const videoBytes = video?.artifactId === props.artifactId ? video.bytes : undefined;
  const videoFailed = video?.artifactId === props.artifactId && video.failed === true;
  const videoPlayFailed = videoFailed && video?.playFailed === true;

  async function startDownload(src?: string) {
    setDownloadError(null);
    try {
      if (videoBytes) downloadArtifactBytes(props.name, props.mimeType, videoBytes);
      else if (src) downloadArtifactUrl(props.name, src);
      else await downloadArtifact(props.target, props.artifactId, props.name);
    } catch {
      setDownloadError(t`Could not download ${props.name}. Try again.`);
    }
  }

  if (isAttachmentAudioMimeType(props.mimeType)) {
    return (
      <BuiCard className="min-w-[280px] p-4 text-foreground">
        <AudioArtifactPreview
          key={JSON.stringify([props.target, props.artifactId, props.mimeType])}
          {...props}
          onDownload={startDownload}
        />
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </BuiCard>
    );
  }

  if (!previewable) {
    return (
      <div>
        <BuiCard className="overflow-hidden">
          <button
            type="button"
            data-message-attachment
            onClick={() => void startDownload()}
            className="w-full px-4 py-3 text-start text-body text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
          >
            <div className="font-medium">{props.name}</div>
            <div className="mt-1 flex gap-2 text-muted-foreground">
              <span>{props.mimeType}</span>
              <span>{formatSize(props.size)}</span>
            </div>
          </button>
        </BuiCard>
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
    );
  }

  const previewDialog = (
    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
      <DialogContent
        onKeyDown={(event) =>
          selectFilePreviewContents(
            event,
            event.currentTarget.querySelector("[data-file-preview-body]"),
          )
        }
        showCloseButton={false}
        initialFocus={closeButton}
        finalFocus={previewButton}
        className="flex h-[min(88vh,900px)] w-[min(960px,94vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
      >
        <FilePreview
          {...props}
          initialBytes={videoBytes}
          closeButtonRef={closeButton}
          onClose={() => setPreviewOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );

  if (VIDEO_MIME_TYPES.has(props.mimeType) && !videoFailed) {
    return (
      <>
        <div className="max-w-full">
          <InlineVideo
            key={JSON.stringify([props.target, props.artifactId])}
            {...props}
            expandButtonRef={previewButton}
            report={setVideo}
            onExpand={() => setPreviewOpen(true)}
            onDownload={startDownload}
          />
          {downloadError ? <DownloadError message={downloadError} /> : null}
        </div>
        {previewDialog}
      </>
    );
  }

  return (
    <>
      <div>
        <BuiCard className="flex min-w-[280px] overflow-hidden text-start text-foreground">
          <button
            data-message-attachment
            ref={previewButton}
            type="button"
            aria-label={t`Preview ${props.name}`}
            onClick={() => setPreviewOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start hover:bg-accent"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-muted text-foreground">
              {props.mimeType === "text/html" ? (
                <Code2 size={21} strokeWidth={1.8} />
              ) : (
                <FileText size={21} strokeWidth={1.8} />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-body font-medium">{props.name}</span>
              <span className="mt-0.5 block text-body-sm text-muted-foreground">
                {formatSize(props.size)}
              </span>
            </span>
          </button>
          <IconTooltip label={t`Download ${props.name}`}>
            <button
              type="button"
              aria-label={t`Download ${props.name}`}
              onClick={() => void startDownload()}
              className="grid w-14 shrink-0 place-items-center border-s border-border text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Download size={19} strokeWidth={1.8} />
            </button>
          </IconTooltip>
        </BuiCard>
        {downloadError ? <DownloadError message={downloadError} /> : null}
        {videoPlayFailed ? <DownloadError message={t`Could not play that clip.`} /> : null}
      </div>
      {previewDialog}
    </>
  );
}

type InlineVideoState = {
  artifactId: string;
  bytes?: Uint8Array;
  failed?: boolean;
  /** The clip failed after the reader pressed Play, so the card says why it fell back. */
  playFailed?: boolean;
} | null;

// Portrait clips narrow to fit the height cap instead of growing letterbox bars.
const VIDEO_MAX_WIDTH = 320;
const VIDEO_MAX_HEIGHT = 400;
const MIN_VIDEO_RATIO = 9 / 21;
const MAX_VIDEO_RATIO = 21 / 9;
// A frame just past zero is the poster: many encoders emit a black first frame.
const POSTER_FRAME = "#t=0.1";

function InlineVideo(
  props: ArtifactFileCardProps & {
    expandButtonRef: RefObject<HTMLButtonElement | null>;
    report: Dispatch<SetStateAction<InlineVideoState>>;
    onExpand: () => void;
    onDownload: () => Promise<void>;
  },
) {
  const { target, artifactId, name, mimeType, expandButtonRef, report, onExpand, onDownload } =
    props;
  const { t } = useLingui();
  // Same label as the file card's preview button, which opens the same dialog.
  const expandLabel = t`Preview ${props.name}`;
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const near = useNearViewport(box);
  const [src, setSrc] = useState<string>();
  const [ratio, setRatio] = useState(16 / 9);
  const [duration, setDuration] = useState<number>();
  const [playing, setPlaying] = useState(false);
  // Play pressed while the bytes are still loading starts the clip once they arrive.
  const [playQueued, setPlayQueued] = useState<{ fromKeyboard: boolean } | null>(null);
  const targetBotId = "botId" in target ? target.botId : undefined;
  const targetGroupId = "groupId" in target ? target.groupId : undefined;
  // The chat pauses attachment playback while another view is in front.
  const paused = useContext(AttachmentPlaybackPausedContext);

  useEffect(() => {
    if (paused) video.current?.pause();
  }, [paused]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let url: string | undefined;
    const artifactTarget: ArtifactTarget =
      targetBotId !== undefined ? { botId: targetBotId } : { groupId: targetGroupId! };
    void fetchArtifactBytes(artifactTarget, artifactId)
      .then((bytes) => {
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
        report({ artifactId, bytes });
        setSrc(url);
      })
      .catch(() => {
        if (!cancelled) report({ artifactId, failed: true });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [near, targetBotId, targetGroupId, artifactId, mimeType, report]);

  function play(fromKeyboard: boolean) {
    const player = video.current;
    if (paused) return;
    if (!player) {
      setPlayQueued({ fromKeyboard });
      return;
    }
    setPlayQueued(null);
    setPlaying(true);
    player.currentTime = 0;
    // Keyboard users follow into the player; a mouse click would only paint a focus ring on it.
    if (fromKeyboard) player.focus();
    void player.play().catch(() => {});
  }

  useEffect(() => {
    if (playQueued && src) play(playQueued.fromKeyboard);
  });

  const shownRatio = Math.min(MAX_VIDEO_RATIO, Math.max(MIN_VIDEO_RATIO, ratio));
  const overlayButton =
    "grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-safe:transition-colors";
  return (
    <div
      ref={box}
      data-testid="inline-video"
      className="group relative overflow-hidden rounded-[20px] bg-black ring-1 ring-border"
      style={{
        aspectRatio: shownRatio,
        width: Math.min(VIDEO_MAX_WIDTH, Math.round(VIDEO_MAX_HEIGHT * shownRatio)),
        maxWidth: "100%",
      }}
    >
      {src ? (
        // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
        <video
          ref={video}
          src={`${src}${POSTER_FRAME}`}
          controls={playing}
          playsInline
          preload="auto"
          aria-label={name}
          tabIndex={playing ? 0 : -1}
          className="absolute inset-0 h-full w-full object-contain"
          onLoadedMetadata={(event) => {
            const { videoWidth, videoHeight, duration: length } = event.currentTarget;
            if (videoWidth > 0 && videoHeight > 0) setRatio(videoWidth / videoHeight);
            if (Number.isFinite(length)) setDuration(length);
          }}
          onError={() => report({ artifactId, failed: true, playFailed: playing })}
        />
      ) : null}
      {playing ? null : (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/70 to-transparent"
          />
          <div className="pointer-events-none absolute inset-x-3 bottom-2.5 flex items-center gap-2 text-body-sm text-white">
            <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
            {duration !== undefined ? (
              <span className="shrink-0 rounded-full bg-black/55 px-2 py-0.5 tabular-nums">
                {formatDuration(duration)}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={t`Play ${name}`}
            aria-busy={!src}
            disabled={!near}
            onClick={(event) => play(event.detail === 0)}
            className="peer absolute inset-0 grid place-items-center focus-visible:outline-none"
          >
            <span className="grid size-16 place-items-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/25 backdrop-blur-md motion-safe:transition-transform motion-safe:group-hover:scale-105">
              {src ? (
                <Play className="ms-1 size-7 fill-current" strokeWidth={1.5} />
              ) : (
                <Spinner aria-label={t`Loading preview…`} />
              )}
            </span>
          </button>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[20px] ring-white ring-inset peer-focus-visible:ring-2"
          />
        </>
      )}
      <div className="absolute end-2 top-2 flex gap-1.5">
        <IconTooltip label={expandLabel}>
          <button
            ref={expandButtonRef}
            type="button"
            aria-label={expandLabel}
            onClick={() => {
              video.current?.pause();
              onExpand();
            }}
            className={overlayButton}
          >
            <Maximize2 size={16} strokeWidth={2} />
          </button>
        </IconTooltip>
        <IconTooltip label={t`Download ${name}`}>
          <button
            type="button"
            aria-label={t`Download ${name}`}
            onClick={() => void onDownload()}
            className={overlayButton}
          >
            <Download size={16} strokeWidth={2} />
          </button>
        </IconTooltip>
      </div>
    </div>
  );
}

function formatDuration(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function FilePreview({
  target,
  artifactId,
  name,
  mimeType,
  initialBytes,
  closeButtonRef,
  onClose,
}: ArtifactFileCardProps & {
  initialBytes?: Uint8Array;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; bytes: Uint8Array; text?: string }
    | { status: "error"; message: string }
  >(initialBytes ? { status: "ready", bytes: initialBytes } : { status: "loading" });
  const [copied, copy, copyFailed, resetCopy, copyFailedText] = useCopyText();
  const targetBotId = "botId" in target ? target.botId : undefined;
  const targetGroupId = "groupId" in target ? target.groupId : undefined;

  // Bytes the inline player already holds are reused; the preview fetches only without them.
  const hasInitialBytes = initialBytes !== undefined;
  useEffect(() => {
    if (hasInitialBytes) return;
    let cancelled = false;
    const artifactTarget: ArtifactTarget =
      targetBotId !== undefined ? { botId: targetBotId } : { groupId: targetGroupId! };
    void fetchArtifactBytes(artifactTarget, artifactId)
      .then((bytes) => {
        if (cancelled) return;
        if (!isTextPreview(mimeType)) {
          setState({ status: "ready", bytes });
          return;
        }
        try {
          const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          setState({ status: "ready", bytes, text });
        } catch {
          setState({ status: "error", message: t`This file is not valid UTF-8 text.` });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: errorText(error, t`Could not load this file.`),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [hasInitialBytes, artifactId, targetBotId, targetGroupId, mimeType, t]);
  const kind = artifactPreviewKind(mimeType);
  const loadingPreview = (
    <div className="absolute inset-0 grid place-items-center text-muted-foreground">
      <Spinner aria-label={t`Loading preview…`} />
    </div>
  );

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-5">
        <DialogTitle className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
          {name}
        </DialogTitle>
        {state.status === "ready" &&
        state.text !== undefined &&
        (kind === "markdown" || kind === "text") ? (
          <IconTooltip label={copied ? t`Copied` : t`Copy ${name}`}>
            <Button
              variant="ghost"
              size="icon-lg"
              className="rounded-full text-muted-foreground"
              aria-label={copied ? t`Copied` : t`Copy ${name}`}
              onClick={() => void copy(state.text!)}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </IconTooltip>
        ) : null}
        <CopyTextFallback
          open={copyFailed}
          onOpenChange={resetCopy}
          text={copyFailedText}
          label={t`Copy ${name}`}
        />
        <IconTooltip label={t`Download ${name}`}>
          <Button
            variant="ghost"
            size="icon-lg"
            className="rounded-full text-muted-foreground"
            aria-label={t`Download ${name}`}
            onClick={() =>
              void (async () => {
                setDownloadError(null);
                try {
                  if (state.status === "ready") downloadArtifactBytes(name, mimeType, state.bytes);
                  else await downloadArtifact(target, artifactId, name);
                } catch {
                  setDownloadError(t`Could not download ${name}. Try again.`);
                }
              })()
            }
          >
            <Download />
          </Button>
        </IconTooltip>
        <DialogClose
          ref={closeButtonRef}
          aria-label={t`Close preview`}
          render={
            <Button variant="ghost" size="icon-lg" className="rounded-full text-muted-foreground" />
          }
        >
          <X />
        </DialogClose>
      </header>
      {downloadError ? (
        <div className="shrink-0 px-5 pt-4">
          <DownloadError message={downloadError} />
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {state.status === "loading" ? (
          loadingPreview
        ) : state.status === "error" ? (
          <Notice tone="error" className="m-5">
            {state.message}
          </Notice>
        ) : kind === "html" && state.text !== undefined ? (
          <SandboxedHtmlViewer html={state.text} title={name} onEscape={onClose} />
        ) : VIDEO_MIME_TYPES.has(mimeType) ? (
          <VideoPreview bytes={state.bytes} name={name} mimeType={mimeType} />
        ) : kind === "pdf" ? (
          <PdfViewer bytes={state.bytes} title={name} />
        ) : state.text !== undefined && kind === "text" ? (
          <Suspense fallback={loadingPreview}>
            <TextArtifactPreview text={state.text} name={name} />
          </Suspense>
        ) : state.text !== undefined ? (
          <article
            data-file-preview-body
            className="mx-auto w-full max-w-[760px] px-8 py-10 text-body-lg leading-7 text-foreground sm:px-12 sm:py-12"
          >
            <ChatMarkdown>{state.text}</ChatMarkdown>
          </article>
        ) : null}
      </div>
    </>
  );
}

function useArtifactPlayback({ target, artifactId, mimeType }: ArtifactFileCardProps) {
  const [state, setState] = useState<
    { status: "idle" | "loading" | "error" } | { status: "ready"; src: string }
  >({ status: "idle" });
  const lifetime = useRef<{ cancelled: boolean; started: boolean; url?: string }>(null);

  useEffect(() => {
    const current: NonNullable<typeof lifetime.current> = { cancelled: false, started: false };
    lifetime.current = current;
    return () => {
      current.cancelled = true;
      if (current.url) URL.revokeObjectURL(current.url);
    };
  }, []);

  function playbackFailed() {
    const current = lifetime.current;
    if (!current || current.cancelled) return;
    if (current.url) URL.revokeObjectURL(current.url);
    current.url = undefined;
    current.started = false;
    setState({ status: "error" });
  }

  async function loadMedia() {
    const current = lifetime.current;
    if (!current || current.cancelled || current.started) return;
    current.started = true;
    setState({ status: "loading" });
    try {
      const bytes = await fetchArtifactBytes(target, artifactId);
      if (current.cancelled) return;
      current.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
      setState({ status: "ready", src: current.url });
    } catch {
      if (!current.cancelled) playbackFailed();
    }
  }

  return { state, loadMedia, playbackFailed };
}

type PlayableArtifactProps = ArtifactFileCardProps & {
  onDownload: (src?: string) => Promise<void>;
};

function AudioArtifactPreview({ onDownload, ...props }: PlayableArtifactProps) {
  const { t } = useLingui();
  const { name } = props;
  const { state, loadMedia, playbackFailed } = useArtifactPlayback(props);
  const audio = useRef<HTMLAudioElement>(null);
  function applyRate() {
    if (audio.current) audio.current.playbackRate = speechRate.get();
  }
  useEffect(() => {
    if (state.status !== "ready") return;
    const player = audio.current;
    applyRate();
    const unsubscribe = speechRate.subscribe(applyRate);
    void bestEffort("Start attachment audio", player?.play());
    return () => {
      unsubscribe();
      player?.pause();
    };
  }, [state]);

  return (
    <>
      <div className="flex items-center gap-1.5">
        {state.status !== "ready" ? (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={t`Play ${name}`}
            aria-busy={state.status === "loading"}
            disabled={state.status === "loading"}
            onClick={() => void loadMedia()}
          >
            <Play />
          </Button>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-body font-medium">{name}</span>
        <SpeechRateButton />
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={t`Download ${name}`}
          onClick={() => void onDownload()}
          className="text-muted-foreground"
        >
          <Download strokeWidth={1.8} className="size-[19px]" />
        </Button>
      </div>
      {state.status === "loading" ? (
        <span className="text-body text-muted-foreground">
          <Spinner aria-label={t`Loading preview…`} />
        </span>
      ) : state.status === "error" ? (
        <DownloadError message={t`Could not load this file.`} />
      ) : state.status === "ready" ? (
        // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
        <audio
          ref={audio}
          onError={playbackFailed}
          onLoadedMetadata={applyRate}
          onPlay={applyRate}
          src={state.src}
          controls
          controlsList="noplaybackrate"
          preload="metadata"
          aria-label={name}
          className="mt-3 w-full"
        />
      ) : null}
    </>
  );
}

export function VideoPreview({
  bytes,
  name,
  mimeType = "video/mp4",
}: {
  bytes: Uint8Array;
  name: string;
  mimeType?: string;
}) {
  const src = useObjectUrl(bytes, mimeType) ?? undefined;
  return (
    // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
    <video
      src={src}
      controls
      playsInline
      preload="metadata"
      aria-label={name}
      className="h-full w-full object-contain"
    />
  );
}

function DownloadError({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-2 text-start text-body-sm text-destructive">
      {message}
    </div>
  );
}

function formatSize(bytes: number): string {
  const parts = fileSizeParts(bytes, i18n.locale || "en");
  if (!parts) return "";
  const size = parts.amount;
  switch (parts.unit) {
    case "B":
      return translate`${ph({ size })} B`;
    case "KB":
      return translate`${parts.amount} KB`;
    case "MB":
      return translate`${parts.amount} MB`;
    case "GB":
      return translate`${parts.amount} GB`;
    case "TB":
      return translate`${parts.amount} TB`;
  }
}
