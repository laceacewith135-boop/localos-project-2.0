import { Check, Crop, Image as ImageIcon, Link2, Upload, X } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/api';
import type { StudioMediaAsset, WebsiteMediaRecord } from '../../types/website-studio';

export interface CuratedPhotoOption {
  id: string;
  url: string;
  title: string;
  alt: string;
  aspectRatio: '16:9' | '4:3';
  industries: string[];
}

interface ImageStudioModalProps {
  open: boolean;
  websiteId: number | null;
  curatedPhotos: CuratedPhotoOption[];
  clientMedia: WebsiteMediaRecord[];
  onClose: () => void;
  onSelectMedia: (asset: StudioMediaAsset) => void;
  onMediaUploaded: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ImageStudioModal({
  open,
  websiteId,
  curatedPhotos,
  clientMedia,
  onClose,
  onSelectMedia,
  onMediaUploaded,
  onNotify,
}: ImageStudioModalProps) {
  const [tab, setTab] = useState<'curated' | 'upload' | 'external'>('curated');
  const [rawImageSrc, setRawImageSrc] = useState<string | null>(null);
  const [cropRatio, setCropRatio] = useState<'16:9' | '4:3' | '1:1'>('16:9');
  const [zoom, setZoom] = useState<number>(1);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAlt, setUploadAlt] = useState('');
  const [uploading, setUploading] = useState(false);

  const [extUrl, setExtUrl] = useState('');
  const [extAlt, setExtAlt] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!rawImageSrc || !canvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      loadedImgRef.current = img;
      drawCroppedPreview(img, cropRatio, zoom);
    };
    img.src = rawImageSrc;
  }, [rawImageSrc, cropRatio, zoom]);

  function drawCroppedPreview(img: HTMLImageElement, ratio: '16:9' | '4:3' | '1:1', scale: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const targetW = ratio === '1:1' ? 800 : 1200;
    const targetH = ratio === '16:9' ? 675 : ratio === '4:3' ? 900 : 800;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imgRatio = img.width / img.height;
    const targetRatio = targetW / targetH;

    let drawW = targetW;
    let drawH = targetH;
    if (imgRatio > targetRatio) {
      drawH = targetH * scale;
      drawW = drawH * imgRatio;
    } else {
      drawW = targetW * scale;
      drawH = drawW / imgRatio;
    }

    const offsetX = (targetW - drawW) / 2;
    const offsetY = (targetH - drawH) / 2;

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify('Select a JPG, PNG, or WebP photograph.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setRawImageSrc(String(reader.result || ''));
      setUploadTitle(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
      setUploadAlt(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveCroppedUpload(e: FormEvent) {
    e.preventDefault();
    if (!canvasRef.current || !rawImageSrc) return;
    setUploading(true);
    try {
      const dataUrl = canvasRef.current.toDataURL('image/jpeg', 0.82);
      const targetW = canvasRef.current.width;
      const targetH = canvasRef.current.height;
      const res = await apiRequest<{ media: WebsiteMediaRecord }>('/api/sites/media', {
        method: 'POST',
        body: JSON.stringify({
          websiteId,
          title: uploadTitle.trim() || 'Client Project Photograph',
          altText: uploadAlt.trim() || uploadTitle.trim() || 'Client completed project photo',
          category: 'Client Work',
          mimeType: 'image/jpeg',
          width: targetW,
          height: targetH,
          aspectRatio: cropRatio,
          url: dataUrl,
          sourceType: 'CLIENT_UPLOAD',
        }),
      });
      await onMediaUploaded();
      onSelectMedia({
        url: res.media.url,
        alt: res.media.altText,
        caption: res.media.title,
        aspectRatio: cropRatio,
        isClientOwned: true,
      });
      onNotify('Uploaded and optimized client photograph!');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function handleUseExternal(e: FormEvent) {
    e.preventDefault();
    if (!extUrl.trim().startsWith('https://')) {
      onNotify('Enter a valid https:// image URL.', 'error');
      return;
    }
    onSelectMedia({
      url: extUrl.trim(),
      alt: extAlt.trim() || 'Business website photography',
      caption: extAlt.trim() || undefined,
      isClientOwned: false,
    });
    onClose();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">AI Image & Client Media Studio</h2>
            <p className="text-xs text-slate-500">
              Choose curated architectural assets or upload & crop authentic client photographs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('curated')}
            className={`px-3 py-2 border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'curated'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Studio Library & Client Photos ({clientMedia.length + curatedPhotos.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`px-3 py-2 border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'upload'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload & Crop Client Photo</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('external')}
            className={`px-3 py-2 border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === 'external'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Verified HTTPS URL</span>
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          {tab === 'curated' && (
            <>
              {clientMedia.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Client-Uploaded Photography
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {clientMedia.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onSelectMedia({
                            url: m.url,
                            alt: m.altText,
                            caption: m.title,
                            aspectRatio: (m.aspectRatio as '16:9' | '4:3' | '1:1') || '16:9',
                            isClientOwned: true,
                          });
                          onClose();
                        }}
                        className="group text-left border border-slate-200 rounded-xl overflow-hidden hover:border-blue-600 transition-colors"
                      >
                        <img src={m.url} alt={m.altText} className="w-full h-36 object-cover" />
                        <div className="p-2.5">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {m.title}
                          </div>
                          <div className="text-[11px] text-emerald-700 mt-0.5">
                            Client Photo · {m.aspectRatio}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Studio Architectural Photography (Illustrative Templates)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {curatedPhotos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectMedia({
                          url: p.url,
                          alt: p.alt,
                          caption: `${p.title} (Illustrative template photo — replace with verified client work)`,
                          aspectRatio: p.aspectRatio,
                          isClientOwned: false,
                        });
                        onClose();
                      }}
                      className="group text-left border border-slate-200 rounded-xl overflow-hidden hover:border-blue-600 transition-colors"
                    >
                      <img src={p.url} alt={p.alt} className="w-full h-36 object-cover" />
                      <div className="p-2.5">
                        <div className="text-xs font-semibold text-slate-900 truncate">{p.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {p.industries.slice(0, 3).join(', ')} · {p.aspectRatio}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'upload' && (
            <form onSubmit={handleSaveCroppedUpload} className="space-y-4">
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-5 text-center space-y-2">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="text-xs"
                />
                <p className="text-[11px] text-slate-500">
                  Images are cropped to exact aspect ratio and optimized to Web-ready JPEG in-browser before saving.
                </p>
              </div>

              {rawImageSrc && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                  <div className="md:col-span-7 bg-slate-900 rounded-xl overflow-hidden border border-slate-800">
                    <canvas ref={canvasRef} className="w-full h-auto block" />
                  </div>
                  <div className="md:col-span-5 space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                        <Crop className="w-3.5 h-3.5" />
                        <span>Aspect Ratio Preset</span>
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {(['16:9', '4:3', '1:1'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setCropRatio(r)}
                            className={`h-8 rounded-lg border text-xs font-medium ${
                              cropRatio === r
                                ? 'border-blue-600 bg-blue-50 text-blue-700'
                                : 'border-slate-200 text-slate-600'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Crop Zoom ({zoom.toFixed(1)}x)
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={2.2}
                        step={0.1}
                        value={zoom}
                        onChange={(e) => setZoom(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Photo Title
                      </label>
                      <input
                        type="text"
                        required
                        value={uploadTitle}
                        onChange={(e) => setUploadTitle(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        SEO Alt Text
                      </label>
                      <input
                        type="text"
                        required
                        value={uploadAlt}
                        onChange={(e) => setUploadAlt(e.target.value)}
                        placeholder="Describe what appears in this project photo"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={uploading}
                      className="w-full h-10 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60 flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{uploading ? 'Optimizing & Saving...' : 'Save & Apply Cropped Photo'}</span>
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          {tab === 'external' && (
            <form onSubmit={handleUseExternal} className="max-w-lg space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  HTTPS Image URL
                </label>
                <input
                  type="url"
                  required
                  value={extUrl}
                  onChange={(e) => setExtUrl(e.target.value)}
                  placeholder="https://cdn.example.com/project-photo.jpg"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Descriptive Alt Text
                </label>
                <input
                  type="text"
                  required
                  value={extAlt}
                  onChange={(e) => setExtAlt(e.target.value)}
                  placeholder="e.g. Custom standing-seam roof installation in Austin"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <button
                type="submit"
                className="px-4 h-9 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                Apply External Photo
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
