import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import {
  Camera,
  Flashlight,
  FlashlightOff,
  Keyboard,
  RefreshCw,
  X,
} from 'lucide-react';

interface PosCameraScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetectedCode: (code: string) => void;
}

interface NativeBarcodeDetection {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect: (source: HTMLVideoElement) => Promise<NativeBarcodeDetection[]>;
}

type NativeBarcodeDetectorCtor = new (options?: {
  formats?: string[];
}) => NativeBarcodeDetector;

const PREFERRED_BARCODE_FORMATS = [
  'qr_code',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'codabar',
];

function playBeepFeedback(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1040, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.13);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 220);
  } catch {
    // Ignore audio feedback restrictions on mobile browsers
  }
}

export function PosCameraScannerModal({
  isOpen,
  onClose,
  onDetectedCode,
}: PosCameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<IScannerControls | null>(null);
  const rafTimerRef = useRef<number | null>(null);
  const handledRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [manualCode, setManualCode] = useState('');

  const stopCameraResources = useCallback(() => {
    if (rafTimerRef.current !== null) {
      window.clearTimeout(rafTimerRef.current);
      rafTimerRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // Ignore scanner stop cleanup error
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchSupported(false);
    setTorchEnabled(false);
  }, []);

  const handleSuccessCode = useCallback(
    (rawCode: string) => {
      const cleaned = rawCode.trim();
      if (!cleaned || handledRef.current) return;
      handledRef.current = true;
      playBeepFeedback();
      stopCameraResources();
      onDetectedCode(cleaned);
    },
    [onDetectedCode, stopCameraResources],
  );

  useEffect(() => {
    if (!isOpen) {
      stopCameraResources();
      setCameraError(null);
      setManualCode('');
      handledRef.current = false;
      return;
    }

    let cancelled = false;
    handledRef.current = false;
    setCameraError(null);
    setIsStarting(true);

    const startScanner = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'Trình duyệt hoặc kết nối hiện tại chưa hỗ trợ bật camera (cần HTTPS hoặc localhost). Bạn có thể nhập mã trực tiếp bên dưới.',
        );
        setIsStarting(false);
        return;
      }

      try {
        const videoConstraints: MediaTrackConstraints = selectedDeviceId
          ? {
              deviceId: { exact: selectedDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;

        const videoEl = videoRef.current;
        if (!videoEl) {
          setIsStarting(false);
          return;
        }

        videoEl.srcObject = stream;
        await videoEl.play().catch(() => {});

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        }

        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          if (!cancelled) {
            setCameras(allDevices.filter((d) => d.kind === 'videoinput'));
          }
        } catch {
          // Ignore device enumeration errors
        }

        setIsStarting(false);

        // Prefer native BarcodeDetector when supported (fast hardware decoding on Android Chrome)
        const DetectorCtor = (
          window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
        ).BarcodeDetector;

        if (DetectorCtor) {
          try {
            let detector: NativeBarcodeDetector;
            const withGetSupported = DetectorCtor as unknown as {
              getSupportedFormats?: () => Promise<string[]>;
            };
            if (typeof withGetSupported.getSupportedFormats === 'function') {
              const supported = await withGetSupported.getSupportedFormats();
              const formats = PREFERRED_BARCODE_FORMATS.filter((f) =>
                supported.includes(f),
              );
              detector = new DetectorCtor(
                formats.length > 0 ? { formats } : undefined,
              );
            } else {
              detector = new DetectorCtor({ formats: PREFERRED_BARCODE_FORMATS });
            }

            const tick = async () => {
              if (cancelled || handledRef.current || !videoRef.current) return;
              if (videoRef.current.readyState >= 2) {
                try {
                  const found = await detector.detect(videoRef.current);
                  const firstValue = found.find((item) => item.rawValue?.trim())
                    ?.rawValue;
                  if (firstValue) {
                    handleSuccessCode(firstValue);
                    return;
                  }
                } catch {
                  // Ignore single-frame detection errors
                }
              }
              rafTimerRef.current = window.setTimeout(() => {
                void tick();
              }, 160);
            };
            void tick();
            return;
          } catch {
            // Fall through to @zxing/browser if native BarcodeDetector fails initialization
          }
        }

        // Fallback: cross-browser ZXing multi-format scanner (supports QR + 1D barcodes on iOS & desktop)
        const zxingReader = new BrowserMultiFormatReader();
        const controls = await zxingReader.decodeFromStream(
          stream,
          videoEl,
          (result) => {
            if (cancelled || handledRef.current || !result) return;
            const text = result.getText()?.trim();
            if (text) {
              handleSuccessCode(text);
            }
          },
        );
        if (cancelled) {
          controls.stop();
        } else {
          zxingControlsRef.current = controls;
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Bạn chưa cấp quyền sử dụng camera cho trình duyệt. Hãy cho phép quyền Camera rồi thử lại.'
            : err instanceof DOMException && err.name === 'NotFoundError'
              ? 'Không tìm thấy camera trên thiết bị này.'
              : err instanceof Error
                ? `Không thể bật camera: ${err.message}`
                : 'Không thể khởi động camera quét mã.';
        setCameraError(msg);
        setIsStarting(false);
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopCameraResources();
    };
  }, [isOpen, selectedDeviceId, handleSuccessCode, stopCameraResources]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const nextTorch = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as MediaTrackConstraintSet],
      });
      setTorchEnabled(nextTorch);
    } catch {
      // Torch constraint rejected on this device
    }
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const currentIdx = cameras.findIndex((c) => c.deviceId === selectedDeviceId);
    const nextCam = cameras[(currentIdx + 1) % cameras.length];
    if (nextCam) {
      setSelectedDeviceId(nextCam.deviceId);
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleSuccessCode(manualCode);
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-camera-scanner-title"
      data-testid="pos-camera-scanner-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
            <h3
              id="pos-camera-scanner-title"
              className="font-display text-sm sm:text-base font-bold text-slate-900 truncate"
            >
              Quét mã vạch / QR sản phẩm
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng camera quét mã"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="relative aspect-[4/3] w-full bg-slate-950 rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />

            {!cameraError && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="w-56 h-36 border-2 border-emerald-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.38)]" />
              </div>
            )}

            {isStarting && !cameraError && (
              <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-2 text-white text-xs">
                <RefreshCw className="w-5 h-5 animate-spin" aria-hidden="true" />
                <span>Đang bật camera...</span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 bg-slate-900/95 p-4 flex flex-col items-center justify-center text-center text-slate-100 text-xs sm:text-sm gap-2">
                <Camera className="w-7 h-7 text-amber-400" aria-hidden="true" />
                <p>{cameraError}</p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Đưa mã vạch hoặc mã QR vào khung hình để tự động nhận diện.
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              {torchSupported && (
                <button
                  type="button"
                  onClick={() => void handleToggleTorch()}
                  aria-label={torchEnabled ? 'Tắt đèn flash' : 'Bật đèn flash'}
                  title={torchEnabled ? 'Tắt đèn flash' : 'Bật đèn flash'}
                  className={`inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer ${
                    torchEnabled
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {torchEnabled ? (
                    <FlashlightOff className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Flashlight className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Đèn</span>
                </button>
              )}

              {cameras.length > 1 && (
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  aria-label="Đổi camera trước hoặc sau"
                  title="Đổi camera"
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Đổi camera</span>
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={handleManualSubmit}
            className="pt-2 border-t border-slate-200 flex items-center gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Keyboard
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Hoặc nhập mã SKU / mã vạch..."
                aria-label="Nhập mã SKU hoặc mã vạch thủ công"
                className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
              />
            </div>
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
            >
              Chọn mã
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
