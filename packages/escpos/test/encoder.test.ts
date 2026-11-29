import { describe, expect, it } from 'vitest';

import {
  beep,
  concatCommands,
  cut,
  drawerOpen,
  init,
  raster,
} from '../src/encoder.js';

/**
 * البايتات الذهبية (M2-10): كل أمرٍ يساوي ملفَ `ESCPOS-REFERENCE.md` بايتاً
 * بايتاً — فما يصل الطابعة هو ما كتبه المرجع، وما تغيّر في المرجع يفشل هنا.
 */
describe('the ESC/POS encoder', () => {
  it('initializes the printer with ESC @', () => {
    expect([...init()]).toEqual([0x1b, 0x40]);
  });

  it('cuts the paper fully, or partially with its feed', () => {
    expect([...cut()]).toEqual([0x1d, 0x56, 0x00]);
    expect([...cut('full')]).toEqual([0x1d, 0x56, 0x00]);
    expect([...cut('partial')]).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it('opens the drawer with its pulse on pin 2', () => {
    expect([...drawerOpen()]).toEqual([0x1b, 0x70, 0x00, 25, 250]);
  });

  it('beeps twice by default, and refuses a repetition outside one to five', () => {
    expect([...beep()]).toEqual([
      0x1b, 0x28, 0x41, 0x04, 0x00, 0x20, 0x02, 0x05, 0x05,
    ]);
    expect([...beep(3, 2, 4)]).toEqual([
      0x1b, 0x28, 0x41, 0x04, 0x00, 0x20, 0x03, 0x02, 0x04,
    ]);
    expect(() => beep(0)).toThrow();
    expect(() => beep(6)).toThrow();
  });

  it('encodes the raster image with its dimensions little-endian', () => {
    // صورةٌ عرضها 16 نقطة (صفّان بايت) وطولها سطران.
    const bitmap = {
      widthDots: 16,
      heightDots: 2,
      rows: new Uint8Array([0b11111111, 0b00000001, 0b10000000, 0b00000000]),
    };
    const encoded = [...raster(bitmap)];
    expect(encoded.slice(0, 8)).toEqual([
      0x1d, 0x76, 0x30, 0x00, 0x02, 0x00, 0x02, 0x00,
    ]);
    expect(encoded.slice(8)).toEqual([...bitmap.rows]);
  });

  it('carries dimensions past 255 bytes in the second byte, little-endian', () => {
    // عرضٌ 3000 نقطة: 375 بايتاً للسطر = 0x177 → L=0x77، H=0x01.
    const bitmap = {
      widthDots: 3000,
      heightDots: 1,
      rows: new Uint8Array(375),
    };
    const encoded = [...raster(bitmap)];
    expect(encoded.slice(4, 8)).toEqual([0x77, 0x01, 0x01, 0x00]);
  });

  it('refuses a bitmap whose rows do not fill its width and height', () => {
    expect(() =>
      raster({ widthDots: 16, heightDots: 2, rows: new Uint8Array(3) }),
    ).toThrow();
    expect(() =>
      raster({ widthDots: 16, heightDots: 2, rows: new Uint8Array(5) }),
    ).toThrow();
    expect(() =>
      raster({ widthDots: 0, heightDots: 2, rows: new Uint8Array(0) }),
    ).toThrow();
  });

  it('joins the commands byte after byte, so the printer reads one body', () => {
    const body = concatCommands(
      init(),
      raster({
        widthDots: 8,
        heightDots: 1,
        rows: new Uint8Array([0b10101010]),
      }),
      cut(),
    );
    expect([...body]).toEqual([
      0x1b,
      0x40, // التهيئة
      0x1d,
      0x76,
      0x30,
      0x00,
      0x01,
      0x00,
      0x01,
      0x00,
      0b10101010, // الصورة
      0x1d,
      0x56,
      0x00, // القطع
    ]);
  });
});
