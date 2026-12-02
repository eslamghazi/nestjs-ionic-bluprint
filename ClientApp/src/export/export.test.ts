import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qr } from '../qr';
import { exporter } from './index';

const bytes = (b: Blob) =>
  new Promise<Uint8Array>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(new Uint8Array(fr.result as ArrayBuffer));
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(b);
  });

const rows = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, name: i % 2 ? 'أحمد علي' : 'Sara', at: new Date('2026-01-05') }));
const opts = {
  title: 'Users report',
  subtitle: 'All users',
  printedBy: 'Tester',
  columns: [
    { key: 'id', header: 'ID', width: 6 },
    { key: 'name', header: 'Name', width: 24 },
    { key: 'at', header: 'Created', width: 14 },
  ],
  rows,
};

// Logos and fonts are fetched by URL; there is no server in the test, so every fetch fails and the files fall back gracefully.
beforeEach(() => void vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline')));

describe('exporter', () => {
  it('writes an xlsx with the header block, data, and a print footer carrying page x / N', async () => {
    const blob = await exporter.build('xlsx', opts);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await bytes(blob)).buffer as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.getCell('A1').value).toBe('Users report');
    expect(ws.getCell('A5').value).toBe('ID');
    expect(ws.rowCount).toBe(5 + 120);
    expect(ws.getCell('B6').value).toBe('Sara');
    expect(ws.headerFooter.oddFooter).toContain('&P / &N');
  });

  it('writes a multi-page pdf', async () => {
    const out = await bytes(await exporter.build('pdf', opts));
    expect(new TextDecoder().decode(out.slice(0, 5))).toBe('%PDF-');
    const text = new TextDecoder('latin1').decode(out);
    expect((text.match(/\/Type\s*\/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});

describe('qr', () => {
  it('makes a PNG data URL and an SVG', async () => {
    expect(await qr.dataUrl('https://example.com')).toMatch(/^data:image\/png;base64,/);
    expect(await qr.svg('https://example.com')).toContain('<svg');
  });
});
