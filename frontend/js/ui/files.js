import { csvCell } from '../core/format.js';
import { toast } from './toast.js';

export function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('Copiado para a área de transferência')).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('Copiado para a área de transferência'); } catch (_) { toast('Não foi possível copiar', 'error'); }
  ta.remove();
}

export function exportCsv(filename, header, rows) {
  const csv = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Arquivo exportado com sucesso');
}

/* Lê uma imagem e devolve um data URL redimensionado (canvas). */
export function resizeImage(file, { max, square = false, type = 'image/jpeg', quality = 0.78, background = '#fff' }) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (square) {
        canvas.width = max; canvas.height = max;
        const scale = Math.min(max / img.width, max / img.height);
        const w = img.width * scale, h = img.height * scale;
        ctx.drawImage(img, (max - w) / 2, (max - h) / 2, w, h);
      } else {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      URL.revokeObjectURL(url);
      resolve({ dataUrl: canvas.toDataURL(type, quality), width: canvas.width, height: canvas.height });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler a imagem')); };
    img.src = url;
  });
}
