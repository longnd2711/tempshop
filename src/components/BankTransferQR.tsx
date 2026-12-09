import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import QRCode from 'qrcode';
import { formatVnd } from '../utils/shopLogic';
import { buildVietQrImageUrl, buildVietQrPayload } from '../utils/vietqr';

export const VIB_ACCOUNT_NUMBER = '916219452';
export const VIB_BANK_BIN = '970441';
export const VIB_ACCOUNT_NAME = 'Nguyễn Thu Hương';

interface BankTransferQRProps {
  amount: number;
  orderId: string;
  bankName?: string;
  bankBin?: string;
  accountNumber?: string;
  accountName?: string;
}

export function BankTransferQR({
  amount,
  orderId,
  bankName = 'VIB',
  bankBin = VIB_BANK_BIN,
  accountNumber = VIB_ACCOUNT_NUMBER,
  accountName = VIB_ACCOUNT_NAME,
}: BankTransferQRProps) {
  const [localQrDataUrl, setLocalQrDataUrl] = useState<string>('');
  const [useExternalFallback, setUseExternalFallback] = useState(false);
  const [copiedField, setCopiedField] = useState<'account' | 'content' | null>(
    null,
  );

  const vietQrUrl = buildVietQrImageUrl({
    bankBin,
    accountNumber,
    amount,
    orderId,
    accountName,
  });

  useEffect(() => {
    setUseExternalFallback(false);
    let active = true;
    const payload = buildVietQrPayload({
      bankBin,
      accountNumber,
      amount,
      orderId,
    });

    QRCode.toDataURL(payload, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setLocalQrDataUrl(url);
      })
      .catch(() => {
        if (active) {
          setLocalQrDataUrl('');
          setUseExternalFallback(true);
        }
      });

    return () => {
      active = false;
    };
  }, [amount, orderId, bankBin, accountNumber]);

  const copyValue = async (field: 'account' | 'content', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1600);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const activeImgSrc =
    !useExternalFallback && localQrDataUrl ? localQrDataUrl : vietQrUrl;

  return (
    <div
      data-testid="bank-transfer-qr"
      className="p-4 sm:p-5 bg-white border border-slate-300 rounded-xl space-y-3 text-center"
    >
      <div className="w-56 h-56 sm:w-64 sm:h-64 mx-auto bg-white border border-slate-300 rounded-lg p-1.5 flex items-center justify-center overflow-hidden">
        {activeImgSrc ? (
          <img
            src={activeImgSrc}
            referrerPolicy="no-referrer"
            onError={() => {
              if (!useExternalFallback) {
                setUseExternalFallback(true);
              }
            }}
            alt={`Mã QR chuyển khoản ${bankName} chủ tài khoản ${accountName} số tài khoản ${accountNumber} số tiền ${formatVnd(amount)} nội dung ${orderId}`}
            className="w-full h-full object-contain"
          />
        ) : (
          <span className="text-xs text-slate-400 text-center">
            Đang tạo mã QR...
          </span>
        )}
      </div>

      <div className="space-y-1 text-xs sm:text-sm text-slate-900 leading-relaxed">
        <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5">
          <span>
            Ngân hàng: <strong>{bankName}</strong> · STK:{' '}
            <strong className="font-mono tabular-nums">{accountNumber}</strong>
          </span>
          <button
            type="button"
            onClick={() => copyValue('account', accountNumber)}
            aria-label={`Sao chép số tài khoản ${bankName}`}
            title="Sao chép số tài khoản"
            className="p-1 text-slate-500 hover:text-blue-700 rounded cursor-pointer inline-flex items-center"
          >
            {copiedField === 'account' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <div>
          Chủ TK: <strong>{accountName}</strong>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
          <span>
            Số tiền:{' '}
            <strong className="text-blue-700 tabular-nums">
              {formatVnd(amount)}
            </strong>
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1 flex-wrap justify-center">
            <span>Nội dung:</span>
            <strong className="font-mono break-all">{orderId}</strong>
            <button
              type="button"
              onClick={() => copyValue('content', orderId)}
              aria-label="Sao chép nội dung chuyển khoản"
              title="Sao chép nội dung chuyển khoản"
              className="p-1 text-slate-500 hover:text-blue-700 rounded cursor-pointer inline-flex items-center shrink-0"
            >
              {copiedField === 'content' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
