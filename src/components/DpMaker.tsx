"use client";

import {
  ChangeEvent,
  DragEvent,
  KeyboardEvent,
  PointerEvent,
  ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowRight02Icon,
  CheckmarkCircle02Icon,
  Download04Icon,
  ImageAdd02Icon,
  Loading03Icon,
  LockIcon,
  Share08Icon,
  ZoomInAreaIcon,
  ZoomOutAreaIcon,
} from "hugeicons-react";
import { AMBIENT_PETALS } from "./AmbientMark";
import { DP_VENUE, EVENT } from "@/lib/data";

// ---------------------------------------------------------------------------
// Canvas layout. Everything is drawn at 1080×1080 — the size Instagram,
// WhatsApp and X all accept as-is — and the preview is that same canvas
// scaled down with CSS, so what people see is exactly what they download.
// ---------------------------------------------------------------------------

const SIZE = 1080;
const PAD = 72;
const PHOTO = { cx: SIZE / 2, cy: 486, r: 240 };
const RING_GAP = 14;
const MAX_ZOOM = 3;
const NAME_MAX = 40;
const TITLE_MAX = 40;

// The DP has its own palette — #037C3A green and #FFB800 gold — separate from
// the site tokens in globals.css (canvas can't read Tailwind classes anyway).
const C = {
  bg: "#037c3a",
  ink: "#021e0f", // text on gold
  hole: "#04401f", // empty photo circle
  petal: "#03592a",
  accent: "#ffb800",
  cream: "#faf6ee",
  creamDim: "#eef0ed", // lighter than the site's cream-dim so it stays readable on green
};

const BADGES = [
  { id: "attending", label: "Attendee", text: "I’LL BE ATTENDING" },
  { id: "volunteering", label: "Volunteer", text: "I’LL BE VOLUNTEERING" },
  { id: "pitching", label: "Pitching team", text: "I’LL BE PITCHING" },
  { id: "vendor", label: "Vendor", text: "I’LL BE A VENDOR" },
] as const;

type BadgeId = (typeof BADGES)[number]["id"];
type Fonts = { heading: string; body: string; mono: string };
type Assets = { fonts: Fonts; background: HTMLCanvasElement };
type Photo = { source: HTMLCanvasElement; width: number; height: number };
type View = { zoom: number; x: number; y: number };

const DEFAULT_VIEW: View = { zoom: 1, x: 0, y: 0 };

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function photoSize(photo: Photo, zoom: number) {
  const cover = Math.max((2 * PHOTO.r) / photo.width, (2 * PHOTO.r) / photo.height);
  return { w: photo.width * cover * zoom, h: photo.height * cover * zoom };
}

/** Keep the photo covering the whole circle, whatever the zoom or drag. */
function clampView(view: View, photo: Photo | null): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom));
  if (!photo) return { zoom, x: 0, y: 0 };
  const { w, h } = photoSize(photo, zoom);
  const maxX = Math.max(0, (w - 2 * PHOTO.r) / 2);
  const maxY = Math.max(0, (h - 2 * PHOTO.r) / 2);
  return {
    zoom,
    x: Math.min(maxX, Math.max(-maxX, view.x)),
    y: Math.min(maxY, Math.max(-maxY, view.y)),
  };
}

/** Zoom around the centre of the circle, so the framed face stays put. */
function zoomTo(view: View, zoom: number, photo: Photo | null): View {
  const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const ratio = next / view.zoom;
  return clampView({ zoom: next, x: view.x * ratio, y: view.y * ratio }, photo);
}

// ---------------------------------------------------------------------------
// Drawing helpers (no roundRect / letterSpacing — iOS 15 Safari lacks both)
// ---------------------------------------------------------------------------

function context2d(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available");
  return ctx;
}

function pillPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();
}

function trackedWidth(ctx: CanvasRenderingContext2D, text: string, tracking: number) {
  const chars = Array.from(text);
  return (
    chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0) +
    tracking * (chars.length - 1)
  );
}

function drawTracked(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tracking: number,
  align: "left" | "center" | "right",
) {
  const total = trackedWidth(ctx, text, tracking);
  let cursor = align === "center" ? x - total / 2 : align === "right" ? x - total : x;
  ctx.save();
  ctx.textAlign = "left";
  for (const ch of Array.from(text)) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + tracking;
  }
  ctx.restore();
}

/** Shrink the font until the text fits the width. */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  family: string,
  max: number,
  min: number,
  maxWidth: number,
) {
  let size = max;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > min && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
}

// ---------------------------------------------------------------------------
// The static layer — background, petals, logo, date — painted once.
// ---------------------------------------------------------------------------

function paintBackground(fonts: Fonts, wordmark: HTMLImageElement | null) {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = context2d(canvas);

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Darken toward the corners so the photo in the middle carries the light.
  const vignette = ctx.createRadialGradient(PHOTO.cx, PHOTO.cy, 220, PHOTO.cx, PHOTO.cy, 820);
  vignette.addColorStop(0, "rgba(2, 30, 15, 0)");
  vignette.addColorStop(1, "rgba(2, 30, 15, 0.45)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, SIZE, SIZE);

  ctx.fillStyle = "rgba(250, 246, 238, 0.06)";
  for (let y = 18; y < SIZE; y += 36) {
    for (let x = 18; x < SIZE; x += 36) {
      ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
    }
  }

  // Petals framing the photo, peeking out past the ring on the diagonals.
  const scale = 3.2;
  ctx.save();
  ctx.translate(PHOTO.cx - 100 * scale, PHOTO.cy - 100 * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = C.petal;
  for (const petal of AMBIENT_PETALS) {
    ctx.globalAlpha = petal.opacity;
    ctx.fill(new Path2D(petal.d));
  }
  ctx.restore();

  // Top row: wordmark left, edition right.
  if (wordmark) {
    const h = 88;
    ctx.drawImage(wordmark, PAD, 62, (wordmark.naturalWidth / wordmark.naturalHeight) * h, h);
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "right";
  ctx.fillStyle = C.accent;
  ctx.font = `600 44px ${fonts.heading}`;
  ctx.fillText(EVENT.cohort, SIZE - PAD, 112);
  ctx.fillStyle = C.creamDim;
  ctx.font = `700 17px ${fonts.body}`;
  drawTracked(ctx, "FOUNDING EDITION", SIZE - PAD, 144, 3.4, "right");

  // Footer: date left, city right.
  ctx.strokeStyle = "rgba(250, 246, 238, 0.18)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, 966);
  ctx.lineTo(SIZE - PAD, 966);
  ctx.stroke();

  ctx.font = `500 24px ${fonts.mono}`;
  ctx.textAlign = "left";
  ctx.fillStyle = C.accent;
  ctx.fillText(EVENT.dateLabel.toUpperCase(), PAD, 1016);
  ctx.textAlign = "right";
  ctx.fillStyle = C.creamDim;
  ctx.fillText(DP_VENUE.toUpperCase(), SIZE - PAD, 1016);

  return canvas;
}

// ---------------------------------------------------------------------------
// The dynamic layer — photo, ring, badge, name — redrawn on every change.
// ---------------------------------------------------------------------------

function drawDp(
  ctx: CanvasRenderingContext2D,
  { fonts, background }: Assets,
  photo: Photo | null,
  view: View,
  badge: string,
  name: string,
  title: string,
) {
  const { cx, cy, r } = PHOTO;
  ctx.drawImage(background, 0, 0);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = C.hole;
  ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  if (photo) {
    const { w, h } = photoSize(photo, view.zoom);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo.source, cx - w / 2 + view.x, cy - h / 2 + view.y, w, h);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, r + RING_GAP, 0, Math.PI * 2);
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 8;
  ctx.stroke();

  // Badge pill sitting on the bottom of the ring.
  ctx.font = `900 26px ${fonts.body}`;
  const tracking = 4.5;
  const pillH = 66;
  const pillW = trackedWidth(ctx, badge, tracking) + 76;
  const pillX = cx - pillW / 2;
  const pillY = cy + r + RING_GAP - pillH / 2;
  pillPath(ctx, pillX, pillY, pillW, pillH);
  ctx.lineWidth = 12;
  ctx.strokeStyle = C.bg;
  ctx.stroke();
  ctx.fillStyle = C.accent;
  ctx.fill();
  const m = ctx.measureText(badge);
  const baseline = pillY + pillH / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  ctx.fillStyle = C.ink;
  ctx.textBaseline = "alphabetic";
  drawTracked(ctx, badge, cx, baseline, tracking, "center");

  // Name (+ optional title).
  const hasTitle = title.length > 0;
  const shownName = name || "Your Name";
  ctx.textAlign = "center";
  ctx.fillStyle = C.cream;
  ctx.globalAlpha = name ? 1 : 0.3;
  fitFont(ctx, shownName, 600, fonts.heading, 70, 40, SIZE - 2 * PAD);
  ctx.fillText(shownName, cx, hasTitle ? 866 : 890);
  ctx.globalAlpha = 1;

  if (hasTitle) {
    ctx.fillStyle = C.creamDim;
    fitFont(ctx, title, 500, fonts.body, 30, 22, SIZE - 2 * PAD);
    ctx.fillText(title, cx, 920);
  }
}

// ---------------------------------------------------------------------------
// Browser plumbing
// ---------------------------------------------------------------------------

/** next/font generates family names, so read them off the CSS variables. */
function readFonts(): Fonts {
  const css = getComputedStyle(document.documentElement);
  const family = (variable: string, fallback: string) => {
    const value = css.getPropertyValue(variable).trim();
    return value ? `${value}, ${fallback}` : fallback;
  };
  return {
    heading: family("--font-clash-display", "sans-serif"),
    body: family("--font-satoshi", "sans-serif"),
    mono: family("--font-geist-mono", "monospace"),
  };
}

/**
 * Decode the upload and downscale it once, so dragging a 12MP phone photo
 * stays smooth. The short side keeps enough pixels for the circle at max zoom.
 */
async function readPhoto(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not decode image"));
      img.src = url;
    });
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new Error("Empty image");
    const scale = Math.min(1, (2 * PHOTO.r * MAX_ZOOM * 1.1) / Math.min(w, h), 4096 / Math.max(w, h));
    const source = document.createElement("canvas");
    source.width = Math.round(w * scale);
    source.height = Math.round(h * scale);
    const ctx = context2d(source);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, source.width, source.height);
    return { source, width: source.width, height: source.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let fileShareSupport: boolean | undefined;
function canShareFiles() {
  if (fileShareSupport === undefined) {
    try {
      fileShareSupport =
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [new File([""], "dp.jpg", { type: "image/jpeg" })] });
    } catch {
      fileShareSupport = false;
    }
  }
  return fileShareSupport;
}
const subscribeNever = () => () => {};

function fileName(name: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `mis-1-0-dp${slug ? `-${slug}` : ""}.jpg`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const INPUT =
  "w-full rounded-full border border-brand-700 bg-brand-950/60 px-4 py-3 text-base text-cream placeholder:text-cream-dim/60 outline-none transition-colors duration-200 focus:border-gold-400 sm:text-sm";

export default function DpMaker() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);

  const [assets, setAssets] = useState<Assets | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [view, setView] = useState<View>(DEFAULT_VIEW);
  const [badge, setBadge] = useState<BadgeId>("attending");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const shareSupported = useSyncExternalStore(subscribeNever, canShareFiles, () => false);

  const cleanName = name.replace(/\s+/g, " ").trim();
  const cleanTitle = title.replace(/\s+/g, " ").trim();
  const badgeText = BADGES.find((b) => b.id === badge)?.text ?? BADGES[0].text;
  const ready = Boolean(assets && photo && cleanName);

  // Load fonts + logo once, then paint the static layer.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const fonts = readFonts();
      const wordmark = new Image();
      wordmark.src = "/MIS_LOGO_wordmark.png";
      const [logoOk] = await Promise.all([
        wordmark.decode().then(() => true, () => false),
        ...[
          `600 70px ${fonts.heading}`,
          `900 26px ${fonts.body}`,
          `700 17px ${fonts.body}`,
          `500 30px ${fonts.body}`,
          `500 24px ${fonts.mono}`,
        ].map((font) => document.fonts.load(font).catch(() => [])),
      ]);
      if (cancelled) return;
      setAssets({ fonts, background: paintBackground(fonts, logoOk ? wordmark : null) });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !assets) return;
    drawDp(context2d(canvas), assets, photo, view, badgeText, cleanName, cleanTitle);
  }, [assets, photo, view, badgeText, cleanName, cleanTitle]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.type && !file.type.startsWith("image/")) {
      setError("That file isn't an image. Pick a JPG or PNG photo.");
      return;
    }
    setError(null);
    setLoadingPhoto(true);
    try {
      const next = await readPhoto(file);
      setPhoto(next);
      setView(DEFAULT_VIEW);
      setSaved(false);
    } catch {
      setError(
        "We couldn't read that photo. Try a JPG or PNG (some HEIC photos need converting first).",
      );
    } finally {
      setLoadingPhoto(false);
    }
  }

  function onFileChange(e: ChangeEvent<HTMLInputElement>) {
    handleFile(e.target.files?.[0]);
    e.target.value = ""; // allow re-picking the same file
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    handleFile(e.dataTransfer.files?.[0]);
  }

  // Drag to reposition, pinch to zoom.
  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    if (!photo) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom };
    }
  }

  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !photo) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.current.size === 1) {
      const k = SIZE / e.currentTarget.getBoundingClientRect().width;
      const dx = (e.clientX - prev.x) * k;
      const dy = (e.clientY - prev.y) * k;
      setView((v) => clampView({ ...v, x: v.x + dx, y: v.y + dy }, photo));
    } else if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = Array.from(pointers.current.values());
      const { distance, zoom } = pinch.current;
      const next = (zoom * Math.hypot(a.x - b.x, a.y - b.y)) / distance;
      setView((v) => zoomTo(v, next, photo));
    }
  }

  function onPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  function onKeyDown(e: KeyboardEvent<HTMLCanvasElement>) {
    if (!photo) return;
    const step = e.shiftKey ? 48 : 16;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      setView((v) => clampView({ ...v, x: v.x + dx, y: v.y + dy }, photo));
    } else if (e.key === "+" || e.key === "=") {
      setView((v) => zoomTo(v, v.zoom + 0.1, photo));
    } else if (e.key === "-") {
      setView((v) => zoomTo(v, v.zoom - 0.1, photo));
    }
  }

  // Built synchronously from the visible canvas so the share sheet still
  // counts as a direct response to the tap (iOS Safari is strict about this).
  function exportFile() {
    const canvas = canvasRef.current;
    if (!canvas || !ready) return null;
    const data = atob(canvas.toDataURL("image/jpeg", 0.95).split(",")[1]);
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
    return new File([bytes], fileName(cleanName), { type: "image/jpeg" });
  }

  function download() {
    const file = exportFile();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setSaved(true);
  }

  async function share() {
    const file = exportFile();
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: `${EVENT.name} — ${EVENT.cohort}` });
      setSaved(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError("Sharing didn't work on this device. Use Download instead.");
    }
  }

  const hint = !photo
    ? "Add a photo to continue."
    : !cleanName
      ? "Add your name to continue."
      : null;

  return (
    <div className="grid w-full max-w-5xl items-start gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-12">
      {/* Preview */}
      <div className="flex flex-col gap-3 lg:sticky lg:top-28">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`relative overflow-hidden rounded-3xl border bg-brand-950 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)] transition-colors duration-200 ${
            dragOver ? "border-gold-400" : "border-brand-800"
          }`}
        >
          <canvas
            ref={canvasRef}
            width={SIZE}
            height={SIZE}
            role="img"
            aria-label={`Preview of your ${EVENT.cohort} display picture`}
            tabIndex={photo ? 0 : -1}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
            className={`block aspect-square h-auto w-full outline-none focus-visible:ring-2 focus-visible:ring-gold-400 ${
              photo ? "cursor-grab touch-none select-none active:cursor-grabbing" : ""
            }`}
          />
          {!assets && <div className="absolute inset-0 animate-pulse bg-brand-900" />}
          {!photo && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={loadingPhoto}
              className="absolute left-1/2 top-[45%] flex aspect-square w-[44.4%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-2 rounded-full text-cream transition-colors duration-200 hover:bg-brand-800/50 focus-visible:bg-brand-800/50 focus-visible:outline-none"
            >
              {loadingPhoto ? (
                <Loading03Icon size={28} className="animate-spin text-gold-300" />
              ) : (
                <ImageAdd02Icon size={28} className="text-gold-300" />
              )}
              <span className="text-sm font-semibold">
                {loadingPhoto ? "Loading…" : "Add your photo"}
              </span>
              <span className="hidden text-xs text-cream-dim sm:block">or drop it here</span>
            </button>
          )}
        </div>
        <p className="text-center text-xs text-cream-dim">
          {photo
            ? "Drag to reposition. Pinch or use the slider to zoom."
            : "Square, 1080 × 1080 — ready for WhatsApp, Instagram, X and LinkedIn."}
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-col gap-7 rounded-3xl border border-brand-800 bg-brand-900/40 p-6 sm:p-8">
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          onChange={onFileChange}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />

        <Step number="01" title="Your photo">
          <div className="flex flex-col gap-4">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={loadingPhoto}
              className="inline-flex w-fit items-center gap-2 rounded-full border border-brand-600 bg-brand-800 px-5 py-2.5 text-sm font-semibold text-cream transition-all duration-200 hover:border-gold-400/60 hover:bg-brand-700 disabled:opacity-50"
            >
              <ImageAdd02Icon size={18} className="text-gold-300" />
              {photo ? "Change photo" : "Upload photo"}
            </button>
            <label className="flex items-center gap-3">
              <span className="sr-only">Zoom</span>
              <ZoomOutAreaIcon size={18} className="shrink-0 text-cream-dim" aria-hidden="true" />
              <input
                type="range"
                min={1}
                max={MAX_ZOOM}
                step={0.01}
                value={view.zoom}
                disabled={!photo}
                onChange={(e) => setView((v) => zoomTo(v, Number(e.target.value), photo))}
                className="w-full accent-gold-400 disabled:opacity-40"
              />
              <ZoomInAreaIcon size={18} className="shrink-0 text-cream-dim" aria-hidden="true" />
            </label>
          </div>
        </Step>

        <Step number="02" title="Your details">
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-2">
              <span className="flex items-baseline justify-between text-sm font-medium text-cream">
                <span>
                  Name<span className="text-gold-400"> *</span>
                </span>
                <span className="font-mono text-xs text-cream-dim">
                  {name.length}/{NAME_MAX}
                </span>
              </span>
              <input
                type="text"
                value={name}
                maxLength={NAME_MAX}
                autoComplete="name"
                placeholder="As you'd like it on your DP"
                onChange={(e) => setName(e.target.value)}
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="flex items-baseline justify-between text-sm font-medium text-cream">
                <span>
                  Title or school <span className="text-cream-dim">(optional)</span>
                </span>
                <span className="font-mono text-xs text-cream-dim">
                  {title.length}/{TITLE_MAX}
                </span>
              </span>
              <input
                type="text"
                value={title}
                maxLength={TITLE_MAX}
                autoComplete="organization-title"
                placeholder="e.g. Student, LAUTECH"
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT}
              />
            </label>
          </div>
        </Step>

        <Step number="03" title="Your role">
          <div role="radiogroup" aria-label="Role" className="grid grid-cols-2 gap-2">
            {BADGES.map((b) => {
              const checked = badge === b.id;
              return (
                <label
                  key={b.id}
                  className={`flex cursor-pointer items-center justify-center rounded-full border px-2 py-2.5 text-center text-xs font-semibold transition-all duration-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-400/60 ${
                    checked
                      ? "border-gold-400 bg-gold-400/10 text-gold-200"
                      : "border-brand-700 text-cream-dim hover:border-brand-600 hover:text-cream"
                  }`}
                >
                  <input
                    type="radio"
                    name="dp-badge"
                    value={b.id}
                    checked={checked}
                    onChange={() => setBadge(b.id)}
                    className="sr-only"
                  />
                  {b.label}
                </label>
              );
            })}
          </div>
        </Step>

        <div className="flex flex-col gap-3 border-t border-brand-800 pt-6">
          {error && (
            <p className="text-sm text-red-400" role="alert">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={download}
              disabled={!ready}
              className="group inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-gold-400 px-6 py-3 text-sm font-semibold tracking-wide text-brand-950 shadow-[0_0_0_1px_rgba(254,190,24,0.4)] transition-all duration-200 hover:scale-[1.03] hover:bg-gold-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100"
            >
              <Download04Icon size={18} />
              Download DP
            </button>
            {shareSupported && (
              <button
                type="button"
                onClick={share}
                disabled={!ready}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-brand-600 bg-brand-800 px-6 py-3 text-sm font-semibold tracking-wide text-cream transition-all duration-200 hover:scale-[1.03] hover:border-gold-400/60 hover:bg-brand-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100"
              >
                <Share08Icon size={18} />
                Share
              </button>
            )}
          </div>
          {hint && <p className="text-center text-xs text-cream-dim">{hint}</p>}
          {shareSupported && !hint && (
            <p className="text-center text-xs text-cream-dim">
              On iPhone, tap Share then &ldquo;Save Image&rdquo; to put it in Photos.
            </p>
          )}
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-cream-dim/80">
            <LockIcon size={14} className="shrink-0" />
            Made in your browser. Your photo is never uploaded.
          </p>
        </div>

        {saved && (
          <div className="flex flex-col gap-3 rounded-2xl border border-gold-400/40 bg-brand-900/60 p-5 animate-tick">
            <p className="flex items-center gap-2 text-sm font-semibold text-cream">
              <CheckmarkCircle02Icon size={18} className="text-gold-300" />
              Your DP is ready. Post it and tag a friend who should be there.
            </p>
            <a
              href={EVENT.ticketsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex w-fit items-center gap-1.5 text-sm font-medium text-gold-300 transition-colors hover:text-gold-200"
            >
              No ticket yet? Get yours
              <ArrowRight02Icon
                size={16}
                className="transition-transform duration-200 group-hover:translate-x-1"
              />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

function Step({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="flex items-center gap-3 font-heading text-base font-semibold text-cream">
        <span className="font-mono text-xs font-medium text-gold-300">{number}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}
