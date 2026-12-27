import {Download, RotateCcw, Save, Sparkles, Upload, X} from 'lucide-react';
import {useEffect, useRef, useState, type ChangeEvent} from 'react';
import type {InventoryItem} from '@/src/types/domain';

interface PhotoWatermarkStudioModalProps {
  open: boolean;
  item: InventoryItem | null;
  shopName: string;
  onClose: () => void;
  onSaveCleanedPhoto: (item: InventoryItem, cleanedDataUrl: string) => Promise<void>;
}

type WatermarkCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'none';

export function PhotoWatermarkStudioModal({
  open,
  item,
  shopName,
  onClose,
  onSaveCleanedPhoto,
}: PhotoWatermarkStudioModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [straightenDeg, setStraightenDeg] = useState(0);
  const [brightnessPct, setBrightnessPct] = useState(106);
  const [contrastPct, setContrastPct] = useState(105);
  const [cleanMatBg, setCleanMatBg] = useState(true);
  const [watermarkText, setWatermarkText] = useState(shopName);
  const [watermarkCorner, setWatermarkCorner] = useState<WatermarkCorner>('bottom-right');
  const [watermarkOpacity, setWatermarkOpacity] = useState(45);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setWatermarkText(shopName);
  }, [shopName]);

  // Load existing item photo if available
  useEffect(() => {
    if (!open || !item) {
      return;
    }
    if (item.image_url) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => setSourceImage(img);
      img.onerror = () => setSourceImage(null);
      img.src = item.image_url;
    } else {
      setSourceImage(null);
    }
  }, [open, item]);

  // Render preview on HTML5 Canvas whenever controls change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !open || !item) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const W = 540;
    const H = 740;
    canvas.width = W;
    canvas.height = H;

    // Clean neutral studio backdrop
    ctx.fillStyle = cleanMatBg ? '#f8fafc' : '#e2e8f0';
    ctx.fillRect(0, 0, W, H);

    if (cleanMatBg) {
      // Subtle radial studio light lift
      const grad = ctx.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, 420);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, '#f1f5f9');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate((straightenDeg * Math.PI) / 180);
    ctx.filter = `brightness(${brightnessPct}%) contrast(${contrastPct}%)`;

    const cardW = 420;
    const cardH = 590;

    if (sourceImage) {
      // Subtle soft drop shadow beneath card
      ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 10;
      const scale = Math.min(cardW / sourceImage.width, cardH / sourceImage.height);
      const drawW = sourceImage.width * scale;
      const drawH = sourceImage.height * scale;
      ctx.drawImage(sourceImage, -drawW / 2, -drawH / 2, drawW, drawH);
    } else {
      // Crisp studio card preview silhouette when no photo uploaded yet
      ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 22);
      ctx.fill();
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#eff6ff';
      ctx.fillRect(-cardW / 2 + 24, -cardH / 2 + 76, cardW - 48, 280);
      ctx.strokeStyle = '#bfdbfe';
      ctx.lineWidth = 2;
      ctx.strokeRect(-cardW / 2 + 24, -cardH / 2 + 76, cardW - 48, 280);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 24px "Open Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(item.title.slice(0, 26), -cardW / 2 + 26, -cardH / 2 + 48);

      ctx.fillStyle = '#475569';
      ctx.font = '600 16px "Open Sans", sans-serif';
      ctx.fillText(`${item.category} · ${item.set_name}`, -cardW / 2 + 26, 98);
      ctx.fillText(`#${item.card_number} · ${item.condition} · ${item.finish}`, -cardW / 2 + 26, 128);

      ctx.fillStyle = '#64748b';
      ctx.font = '14px "Open Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Upload a card photo on the right to preview cleanup', 0, -cardH / 2 + 220);
    }
    ctx.restore();

    // Optional corner shop watermark
    if (watermarkCorner !== 'none' && watermarkText.trim()) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, Math.max(0.1, watermarkOpacity / 100));
      ctx.font = '600 18px "Open Sans", sans-serif';
      const label = watermarkText.trim();
      const metrics = ctx.measureText(label);
      const padX = 14;
      const boxW = metrics.width + padX * 2;
      const boxH = 34;

      let x = W - boxW - 24;
      let y = H - boxH - 24;
      if (watermarkCorner === 'bottom-left') {
        x = 24;
        y = H - boxH - 24;
      } else if (watermarkCorner === 'top-right') {
        x = W - boxW - 24;
        y = 24;
      }

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(x, y, boxW, boxH, 8);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + padX, y + boxH / 2);
      ctx.restore();
    }
  }, [
    open,
    item,
    sourceImage,
    straightenDeg,
    brightnessPct,
    contrastPct,
    cleanMatBg,
    watermarkText,
    watermarkCorner,
    watermarkOpacity,
  ]);

  if (!open || !item) {
    return null;
  }

  const handleUploadPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        return;
      }
      const img = new Image();
      img.onload = () => setSourceImage(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const handleOneClickEnhance = () => {
    setStraightenDeg(0);
    setBrightnessPct(110);
    setContrastPct(108);
    setCleanMatBg(true);
    setWatermarkCorner('bottom-right');
    setWatermarkOpacity(45);
  };

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const link = document.createElement('a');
    link.download = `${item.sku.toLowerCase()}-listing-photo.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    setSaving(true);
    try {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      await onSaveCleanedPhoto(item, dataUrl);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Listing Photo Cleanup and Watermark Studio"
    >
      <div className="animate-modal-in w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Listing Photo Cleanup &amp; Shop Watermark
            </h2>
            <p className="text-xs text-slate-500">
              Straighten, brighten, clean the studio mat background, and stamp a subtle shop watermark for {item.title}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close photo studio"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-4">
            <canvas
              ref={canvasRef}
              className="max-h-[440px] w-auto rounded-lg border border-slate-200 bg-white"
            />
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleUploadPhoto}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload Card Photo</span>
              </button>
              <button
                type="button"
                onClick={handleOneClickEnhance}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>One-Click Auto Clean</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setStraightenDeg(0);
                  setBrightnessPct(100);
                  setContrastPct(100);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-800">Lighting &amp; Alignment</div>
              <div>
                <div className="flex justify-between text-xs text-slate-600 mb-1">
                  <span>Straighten Angle</span>
                  <span className="font-mono-tabular">{straightenDeg}°</span>
                </div>
                <input
                  type="range"
                  min={-8}
                  max={8}
                  step={0.5}
                  value={straightenDeg}
                  onChange={(e) => setStraightenDeg(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-600 mb-1">
                  <span>Brightness</span>
                  <span className="font-mono-tabular">{brightnessPct}%</span>
                </div>
                <input
                  type="range"
                  min={85}
                  max={130}
                  value={brightnessPct}
                  onChange={(e) => setBrightnessPct(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-600 mb-1">
                  <span>Contrast</span>
                  <span className="font-mono-tabular">{contrastPct}%</span>
                </div>
                <input
                  type="range"
                  min={85}
                  max={130}
                  value={contrastPct}
                  onChange={(e) => setContrastPct(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cleanMatBg}
                  onChange={(e) => setCleanMatBg(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>Use bright neutral studio backdrop</span>
              </label>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-semibold text-slate-800">Shop Watermark</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Watermark Label</label>
                  <input
                    type="text"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="Your Shop Name"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Placement</label>
                  <select
                    value={watermarkCorner}
                    onChange={(e) => setWatermarkCorner(e.target.value as WatermarkCorner)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="top-right">Top Right</option>
                    <option value="none">No Watermark</option>
                  </select>
                </div>
              </div>
              {watermarkCorner !== 'none' && (
                <div>
                  <div className="flex justify-between text-xs text-slate-600 mb-1">
                    <span>Watermark Subtlety (Opacity)</span>
                    <span className="font-mono-tabular">{watermarkOpacity}%</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={85}
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download PNG</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Attach to Card & Listings'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
