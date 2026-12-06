import QRCode from 'qrcode';
import type { OrderRecord, ShopSettings } from '../types/shop';
import {
  formatOrderDayMonth,
  formatPrintNumber,
  formatVndInWords,
  resolveOrderPrintTitle,
} from './shopSettings';
import { buildVietQrPayload } from './vietqr';

export const K80_RECEIPT_CANVAS_WIDTH = 576;
export const K80_RECEIPT_PADDING_X = 22;

export interface K80ReceiptItemLine {
  title: string;
  unitPriceText: string;
  quantityText: string;
  lineTotalText: string;
}

export interface K80ReceiptSummaryLine {
  label: string;
  valueText: string;
  isGrandTotal?: boolean;
}

export interface K80ReceiptQrBlock {
  payload: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  amountText: string;
  contentText: string;
}

export interface K80ReceiptLayoutModel {
  fileName: string;
  shopName: string;
  headerSubtext: string;
  title: string;
  metaLine: string;
  customerLine: string;
  items: K80ReceiptItemLine[];
  summaryLines: K80ReceiptSummaryLine[];
  amountInWords: string;
  noteText: string;
  footerText: string;
  qrBlock: K80ReceiptQrBlock | null;
}

export function sanitizeOrderReceiptFilename(orderCode: string): string {
  const cleanCode = (orderCode || 'DON-HANG')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `don-hang-${cleanCode || 'tam'}.png`;
}

export function buildK80ReceiptLayoutModel(
  order: OrderRecord,
  settings: ShopSettings,
  mode: 'order' | 'invoice' = 'order',
): K80ReceiptLayoutModel {
  const tpl =
    mode === 'invoice' ? settings.invoiceTemplate : settings.orderTemplate;
  const title = resolveOrderPrintTitle(tpl, mode);
  const dayMonth = formatOrderDayMonth(order);
  const orderCode = (order.orderCode || 'TAM-TINH').trim();

  const customerParts = [
    (order.customerName || '').trim(),
    ...(tpl.showCustomerAddress
      ? [(order.address || '').trim(), (order.phone || '').trim()]
      : []),
  ].filter(Boolean);

  const items: K80ReceiptItemLine[] = order.items.map((item) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const lineTotal = Math.round(unitPrice * qty);
    const variantLabel =
      item.variant && item.variant !== 'Tiêu chuẩn'
        ? ` - ${item.variant}`
        : '';
    const unitLabel = item.unit ? ` (${item.unit})` : '';
    return {
      title: `${item.name}${variantLabel}${unitLabel}`,
      unitPriceText: formatPrintNumber(unitPrice),
      quantityText: String(qty),
      lineTotalText: formatPrintNumber(lineTotal),
    };
  });

  const discountAmount = Math.max(0, Number(order.discountAmount ?? 0) || 0);
  const shippingFee = Math.max(0, Number(order.shippingFee ?? 0) || 0);
  const extraFeesList = Array.isArray(order.extraFees)
    ? order.extraFees.filter((f) => Math.max(0, Number(f.amount) || 0) > 0)
    : [];
  const extraFeeTotal = Math.max(
    0,
    Math.round(Number(order.extraFeeTotal ?? 0) || 0),
  );

  const summaryLines: K80ReceiptSummaryLine[] = [
    {
      label: 'Tổng tiền hàng:',
      valueText: formatPrintNumber(order.subtotal),
    },
  ];

  if (discountAmount > 0) {
    summaryLines.push({
      label: 'Giảm giá:',
      valueText: formatPrintNumber(discountAmount),
    });
  }
  if (shippingFee > 0) {
    summaryLines.push({
      label: 'Phí giao hàng:',
      valueText: formatPrintNumber(shippingFee),
    });
  }
  if (extraFeesList.length > 0) {
    for (const fee of extraFeesList) {
      summaryLines.push({
        label: `Phụ phí (${fee.label}):`,
        valueText: formatPrintNumber(fee.amount),
      });
    }
  } else if (extraFeeTotal > 0) {
    summaryLines.push({
      label: 'Phụ phí:',
      valueText: formatPrintNumber(extraFeeTotal),
    });
  }

  summaryLines.push({
    label: 'Tổng thanh toán:',
    valueText: formatPrintNumber(order.total),
    isGrandTotal: true,
  });

  const paidAmount = Math.max(0, Number(order.paidAmount ?? 0) || 0);
  const remainingAmount = Math.max(0, Math.round(order.total - paidAmount));
  const qrAmount =
    paidAmount > 0 && remainingAmount > 0
      ? remainingAmount
      : Math.max(0, Math.round(order.total));

  const cleanAccountNumber = (settings.bankAccountNumber || '').trim();
  const qrBlock: K80ReceiptQrBlock | null =
    tpl.showBankQr && cleanAccountNumber
      ? {
          payload: buildVietQrPayload({
            bankBin: settings.bankBin,
            accountNumber: cleanAccountNumber,
            amount: qrAmount,
            orderId: orderCode,
          }),
          bankName: (settings.bankName || 'VIB').trim(),
          accountNumber: cleanAccountNumber,
          accountName: (settings.bankAccountName || '').trim(),
          amountText: `${formatPrintNumber(qrAmount)} đ`,
          contentText: orderCode,
        }
      : null;

  return {
    fileName: sanitizeOrderReceiptFilename(orderCode),
    shopName: (settings.shopName || 'VPP Hương Long').trim(),
    headerSubtext: (tpl.headerText || '').trim(),
    title,
    metaLine: `${orderCode} - Ngày ${dayMonth}`,
    customerLine: customerParts.join(' - '),
    items,
    summaryLines,
    amountInWords: `(${formatVndInWords(order.total)})`,
    noteText:
      tpl.showNote && (order.note || '').trim()
        ? `Ghi chú: ${(order.note || '').trim()}`
        : '',
    footerText: (tpl.footerText || '').trim(),
    qrBlock,
  };
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = '';
        }
        // Handle unusually long uninterrupted tokens
        if (ctx.measureText(word).width <= maxWidth) {
          currentLine = word;
        } else {
          let chunk = '';
          for (const char of word) {
            if (ctx.measureText(chunk + char).width > maxWidth && chunk) {
              lines.push(chunk);
              chunk = char;
            } else {
              chunk += char;
            }
          }
          currentLine = chunk;
        }
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

const RECEIPT_FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

export function renderK80ReceiptCanvas(
  model: K80ReceiptLayoutModel,
): HTMLCanvasElement {
  const width = K80_RECEIPT_CANVAS_WIDTH;
  const contentWidth = width - K80_RECEIPT_PADDING_X * 2;

  // First pass: measure total required height on a temporary 2D context
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 1200;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ vẽ ảnh Canvas.');
  }

  const drawOrMeasure = (render: boolean): number => {
    let y = 26;
    const centerX = width / 2;
    const leftX = K80_RECEIPT_PADDING_X;
    const rightX = width - K80_RECEIPT_PADDING_X;

    if (render) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, canvas.height);
      ctx.fillStyle = '#000000';
      ctx.textBaseline = 'top';
    }

    // 1. Shop Name
    ctx.font = `800 28px ${RECEIPT_FONT_FAMILY}`;
    const shopLines = wrapCanvasText(ctx, model.shopName.toUpperCase(), contentWidth);
    for (const line of shopLines) {
      if (render) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000000';
        ctx.fillText(line, centerX, y);
      }
      y += 34;
    }

    // 2. Header Subtext
    if (model.headerSubtext) {
      ctx.font = `500 18px ${RECEIPT_FONT_FAMILY}`;
      const subLines = wrapCanvasText(ctx, model.headerSubtext, contentWidth);
      y += 2;
      for (const line of subLines) {
        if (render) {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#111827';
          ctx.fillText(line, centerX, y);
        }
        y += 23;
      }
    }

    // 3. Document Title
    y += 10;
    ctx.font = `800 25px ${RECEIPT_FONT_FAMILY}`;
    const titleLines = wrapCanvasText(ctx, model.title.toUpperCase(), contentWidth);
    for (const line of titleLines) {
      if (render) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000000';
        ctx.fillText(line, centerX, y);
      }
      y += 31;
    }

    // 4. Meta Line
    y += 4;
    ctx.font = `700 20px ${RECEIPT_FONT_FAMILY}`;
    if (render) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#000000';
      ctx.fillText(model.metaLine, centerX, y);
    }
    y += 26;

    // 5. Customer Line
    if (model.customerLine) {
      ctx.font = `500 19px ${RECEIPT_FONT_FAMILY}`;
      const custLines = wrapCanvasText(ctx, model.customerLine, contentWidth);
      for (const line of custLines) {
        if (render) {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#000000';
          ctx.fillText(line, centerX, y);
        }
        y += 25;
      }
    }

    // 6. Table Header
    y += 12;
    if (render) {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
    }
    y += 10;

    const colPriceX = leftX;
    const colQtyX = leftX + Math.round(contentWidth * 0.52);
    const colTotalX = rightX;

    ctx.font = `700 19px ${RECEIPT_FONT_FAMILY}`;
    if (render) {
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'left';
      ctx.fillText('Đơn giá', colPriceX, y);
      ctx.textAlign = 'center';
      ctx.fillText('SL', colQtyX, y);
      ctx.textAlign = 'right';
      ctx.fillText('Thành tiền', colTotalX, y);
    }
    y += 26;

    if (render) {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
    }
    y += 10;

    // 7. Line Items
    for (const item of model.items) {
      ctx.font = `600 20px ${RECEIPT_FONT_FAMILY}`;
      const itemTitleLines = wrapCanvasText(ctx, item.title, contentWidth);
      for (const line of itemTitleLines) {
        if (render) {
          ctx.textAlign = 'left';
          ctx.fillStyle = '#000000';
          ctx.fillText(line, colPriceX, y);
        }
        y += 25;
      }

      y += 2;
      ctx.font = `500 19px ${RECEIPT_FONT_FAMILY}`;
      if (render) {
        ctx.fillStyle = '#000000';
        ctx.textAlign = 'left';
        ctx.fillText(item.unitPriceText, colPriceX, y);
        ctx.textAlign = 'center';
        ctx.fillText(item.quantityText, colQtyX, y);
        ctx.textAlign = 'right';
        ctx.fillText(item.lineTotalText, colTotalX, y);
      }
      y += 27;

      if (render) {
        ctx.save();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        ctx.lineTo(rightX, y);
        ctx.stroke();
        ctx.restore();
      }
      y += 10;
    }

    // 8. Summary Lines
    y += 4;
    for (const line of model.summaryLines) {
      const isGrand = Boolean(line.isGrandTotal);
      ctx.font = `${isGrand ? '800 23px' : '700 19px'} ${RECEIPT_FONT_FAMILY}`;
      const labelWidth = ctx.measureText(line.label).width;
      const valWidth = ctx.measureText(line.valueText).width;
      if (render) {
        ctx.fillStyle = '#000000';
        ctx.textAlign = 'right';
        ctx.fillText(line.valueText, rightX, y);
        const labelX = Math.max(leftX + labelWidth, rightX - Math.max(130, valWidth + 24));
        ctx.fillText(line.label, labelX, y);
      }
      y += isGrand ? 31 : 26;
    }

    // 9. Amount in words
    y += 4;
    ctx.font = `italic 500 18px ${RECEIPT_FONT_FAMILY}`;
    const wordLines = wrapCanvasText(ctx, model.amountInWords, contentWidth);
    for (const line of wordLines) {
      if (render) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000000';
        ctx.fillText(line, centerX, y);
      }
      y += 24;
    }

    // 10. Note
    if (model.noteText) {
      y += 10;
      ctx.font = `500 18px ${RECEIPT_FONT_FAMILY}`;
      const noteLines = wrapCanvasText(ctx, model.noteText, contentWidth - 20);
      const boxHeight = noteLines.length * 24 + 16;
      if (render) {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(leftX, y, contentWidth, boxHeight);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1;
        ctx.strokeRect(leftX, y, contentWidth, boxHeight);
        ctx.fillStyle = '#000000';
        ctx.textAlign = 'left';
        noteLines.forEach((line, idx) => {
          ctx.fillText(line, leftX + 10, y + 8 + idx * 24);
        });
      }
      y += boxHeight;
    }

    // 11. Footer text
    if (model.footerText) {
      y += 12;
      ctx.font = `500 17px ${RECEIPT_FONT_FAMILY}`;
      const footerLines = wrapCanvasText(ctx, model.footerText, contentWidth);
      for (const line of footerLines) {
        if (render) {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#111827';
          ctx.fillText(line, centerX, y);
        }
        y += 22;
      }
    }

    // 12. Bank QR Block (monochrome thermal-ready)
    if (model.qrBlock) {
      y += 14;
      if (render) {
        ctx.save();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        ctx.lineTo(rightX, y);
        ctx.stroke();
        ctx.restore();
      }
      y += 14;

      ctx.font = `800 19px ${RECEIPT_FONT_FAMILY}`;
      if (render) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#000000';
        ctx.fillText('QUÉT MÃ QR CHUYỂN KHOẢN', centerX, y);
      }
      y += 28;

      const qrBoxSize = 236;
      if (render) {
        try {
          const qr = QRCode.create(model.qrBlock.payload, {
            errorCorrectionLevel: 'M',
          });
          const count = qr.modules.size;
          const quietModules = 2;
          const totalModules = count + quietModules * 2;
          const cellSize = Math.floor(qrBoxSize / totalModules);
          const actualSize = cellSize * totalModules;
          const qrLeft = Math.round(centerX - actualSize / 2);
          const qrTop = y;

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(qrLeft, qrTop, actualSize, actualSize);
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(qrLeft - 2, qrTop - 2, actualSize + 4, actualSize + 4);

          ctx.fillStyle = '#000000';
          for (let row = 0; row < count; row += 1) {
            for (let col = 0; col < count; col += 1) {
              if (qr.modules.get(row, col)) {
                ctx.fillRect(
                  qrLeft + (col + quietModules) * cellSize,
                  qrTop + (row + quietModules) * cellSize,
                  cellSize,
                  cellSize,
                );
              }
            }
          }
        } catch {
          // Leave QR blank if payload generation fails unexpectedly
        }
      }
      y += qrBoxSize + 10;

      const qrInfoLines = [
        `Ngân hàng: ${model.qrBlock.bankName} · STK: ${model.qrBlock.accountNumber}`,
        model.qrBlock.accountName ? `Chủ TK: ${model.qrBlock.accountName}` : '',
        `Số tiền: ${model.qrBlock.amountText} · ND: ${model.qrBlock.contentText}`,
      ].filter(Boolean);

      ctx.font = `600 18px ${RECEIPT_FONT_FAMILY}`;
      for (const rawInfoLine of qrInfoLines) {
        const wrapped = wrapCanvasText(ctx, rawInfoLine, contentWidth);
        for (const line of wrapped) {
          if (render) {
            ctx.textAlign = 'center';
            ctx.fillStyle = '#000000';
            ctx.fillText(line, centerX, y);
          }
          y += 23;
        }
      }
    }

    return y + 26;
  };

  const totalHeight = drawOrMeasure(false);
  canvas.height = totalHeight;
  drawOrMeasure(true);
  return canvas;
}

export async function downloadOrderReceiptImage(
  order: OrderRecord,
  settings: ShopSettings,
  mode: 'order' | 'invoice' = 'order',
): Promise<{ ok: boolean; fileName: string; errorMessage?: string }> {
  if (typeof document === 'undefined') {
    return {
      ok: false,
      fileName: '',
      errorMessage: 'Chỉ hỗ trợ tải ảnh trên trình duyệt.',
    };
  }

  try {
    const model = buildK80ReceiptLayoutModel(order, settings, mode);
    const canvas = renderK80ReceiptCanvas(model);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) {
      return {
        ok: false,
        fileName: model.fileName,
        errorMessage: 'Không thể tạo tệp ảnh PNG đơn hàng.',
      };
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = model.fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
      URL.revokeObjectURL(url);
    }, 1500);

    return { ok: true, fileName: model.fileName };
  } catch (error) {
    return {
      ok: false,
      fileName: '',
      errorMessage:
        error instanceof Error
          ? error.message
          : 'Không thể xuất ảnh đơn hàng.',
    };
  }
}
