// Generates the app icon (yellow rounded square, white sheet, note lines)
// as PNG + multi-size ICO without any external crates.
use std::fs;
use std::path::PathBuf;

const S: u32 = 2048; // master render size

// ---------- minimal PNG/ICO encoding ----------

fn crc32(data: &[u8]) -> u32 {
    let mut c: u32 = 0xFFFF_FFFF;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

fn chunk(tag: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(data.len() + 12);
    v.extend_from_slice(&(data.len() as u32).to_be_bytes());
    v.extend_from_slice(tag);
    v.extend_from_slice(data);
    v.extend_from_slice(&crc32(&[tag.as_slice(), data].concat()).to_be_bytes());
    v
}

fn encode_png(w: u32, h: u32, rgba: &[u8]) -> Vec<u8> {
    let mut out = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    out.extend(chunk(b"IHDR", &ihdr));

    // raw scanlines with filter byte 0
    let stride = (w * 4) as usize;
    let mut raw = Vec::with_capacity((stride + 1) * h as usize);
    for y in 0..h as usize {
        raw.push(0u8);
        raw.extend_from_slice(&rgba[y * stride..(y + 1) * stride]);
    }

    // zlib stream with stored (uncompressed) deflate blocks
    let mut z = vec![0x78, 0x01];
    let mut i = 0usize;
    while i < raw.len() {
        let n = (raw.len() - i).min(65535);
        let last = i + n >= raw.len();
        z.push(if last { 1 } else { 0 });
        z.extend_from_slice(&(n as u16).to_le_bytes());
        z.extend_from_slice(&(!(n as u16)).to_le_bytes());
        z.extend_from_slice(&raw[i..i + n]);
        i += n;
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &byte in &raw {
        a = (a + byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());
    out.extend(chunk(b"IDAT", &z));
    out.extend(chunk(b"IEND", &[]));
    out
}

// ---------- drawing ----------

struct Canvas {
    w: u32,
    h: u32,
    px: Vec<u8>, // RGBA, straight alpha
}

impl Canvas {
    fn new(w: u32, h: u32) -> Self {
        Self { w, h, px: vec![0; (w * h * 4) as usize] }
    }

    fn blend(&mut self, i: usize, c: [u8; 3], cov: f32) {
        if cov <= 0.0 {
            return;
        }
        let a = (cov * 255.0).round().min(255.0) as u32;
        let pa = self.px[i + 3] as u32;
        let na = 255 - a;
        for k in 0..3 {
            let old = self.px[i + k] as u32;
            self.px[i + k] = ((c[k] as u32 * a + old * na) / 255) as u8;
        }
        self.px[i + 3] = (a + (pa * na) / 255) as u8;
    }

    /// Rounded rect filled with a vertical gradient, 1px anti-aliasing.
    fn round_rect_gradient(
        &mut self,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        r: f32,
        top: [u8; 3],
        bottom: [u8; 3],
    ) {
        let cx = (x0 + x1) / 2.0;
        let cy = (y0 + y1) / 2.0;
        let hw = (x1 - x0) / 2.0;
        let hh = (y1 - y0) / 2.0;
        let hr = r.max(0.0);
        let height = y1 - y0;
        for py in y0.floor().max(0.0) as u32..(y1.ceil() as u32).min(self.h) {
            let fy = py as f32 + 0.5;
            let t = ((fy - y0) / height).clamp(0.0, 1.0);
            let col = [
                (top[0] as f32 + (bottom[0] as f32 - top[0] as f32) * t) as u8,
                (top[1] as f32 + (bottom[1] as f32 - top[1] as f32) * t) as u8,
                (top[2] as f32 + (bottom[2] as f32 - top[2] as f32) * t) as u8,
            ];
            for px in x0.floor().max(0.0) as u32..(x1.ceil() as u32).min(self.w) {
                let fx = px as f32 + 0.5;
                let dx = ((fx - cx).abs() - (hw - hr)).max(0.0);
                let dy = ((fy - cy).abs() - (hh - hr)).max(0.0);
                let d = (dx * dx + dy * dy).sqrt() - hr;
                let cov = (0.5 - d).clamp(0.0, 1.0);
                if cov > 0.0 {
                    let i = ((py * self.w + px) * 4) as usize;
                    self.blend(i, col, cov);
                }
            }
        }
    }
}

/// Premultiplied-alpha area-average resample to a square target.
fn resize_square(src: &Canvas, size: u32) -> Canvas {
    let mut dst = Canvas::new(size, size);
    let scale = src.w as f32 / size as f32;
    for dy in 0..size {
        let fy0 = dy as f32 * scale;
        let fy1 = fy0 + scale;
        for dx in 0..size {
            let fx0 = dx as f32 * scale;
            let fx1 = fx0 + scale;
            let (mut r, mut g, mut b, mut a, mut area) = (0f32, 0f32, 0f32, 0f32, 0f32);
            let y0 = fy0.floor() as u32;
            let y1 = (fy1.ceil() as u32).min(src.h);
            let x0 = fx0.floor() as u32;
            let x1 = (fx1.ceil() as u32).min(src.w);
            for sy in y0..y1 {
                let cov_y = (fy1 - sy as f32).min(1.0).min(fy1 - fy0).max(0.0)
                    - (0f32).max(fy0 - sy as f32);
                if cov_y <= 0.0 {
                    continue;
                }
                for sx in x0..x1 {
                    let cov_x = (fx1 - sx as f32).min(1.0).min(fx1 - fx0).max(0.0)
                        - (0f32).max(fx0 - sx as f32);
                    if cov_x <= 0.0 {
                        continue;
                    }
                    let cov = cov_x * cov_y;
                    let i = ((sy * src.w + sx) * 4) as usize;
                    let pa = src.px[i + 3] as f32 / 255.0;
                    r += src.px[i] as f32 * pa * cov;
                    g += src.px[i + 1] as f32 * pa * cov;
                    b += src.px[i + 2] as f32 * pa * cov;
                    a += pa * cov;
                    area += cov;
                }
            }
            if area > 0.0 {
                let k = area.max(1e-6);
                let (r, g, b, a) = (r / k, g / k, b / k, (a / k).min(1.0));
                let inv = if a > 0.0 { 1.0 / a } else { 0.0 };
                let di = ((dy * size + dx) * 4) as usize;
                dst.px[di] = (r * inv).round().clamp(0.0, 255.0) as u8;
                dst.px[di + 1] = (g * inv).round().clamp(0.0, 255.0) as u8;
                dst.px[di + 2] = (b * inv).round().clamp(0.0, 255.0) as u8;
                dst.px[di + 3] = (a * 255.0).round() as u8;
            }
        }
    }
    dst
}

fn master() -> Canvas {
    let mut c = Canvas::new(S, S);
    let s = S as f32;
    // chocolate rounded square
    c.round_rect_gradient(0.0, 0.0, s, s, s * 0.225, [74, 56, 42], [34, 26, 18]);
    // cream sheet
    let sheet = [s * 0.205, s * 0.185, s * 0.795, s * 0.815];
    c.round_rect_gradient(sheet[0], sheet[1], sheet[2], sheet[3], s * 0.055, [250, 246, 238], [239, 230, 214]);
    // note lines: first caramel, then cocoa
    let lx = s * 0.262;
    let lh = s * 0.027;
    let rows = [0.276, 0.368, 0.460, 0.552, 0.644];
    let widths = [0.30, 0.476, 0.476, 0.42, 0.36];
    for (i, ry) in rows.iter().enumerate() {
        let y = s * ry;
        let w = s * widths[i];
        let col = if i == 0 { [201, 154, 91] } else { [138, 114, 88] };
        c.round_rect_gradient(lx, y, lx + w, y + lh, lh / 2.0, col, col);
    }
    c
}

fn make_ico(entries: &[(u32, Vec<u8>)]) -> Vec<u8> {
    let mut v = Vec::new();
    v.extend_from_slice(&[0, 0, 1, 0]); // ICONDIR
    v.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    let mut offset = 6 + 16 * entries.len();
    for (size, png) in entries {
        let dim = if *size >= 256 { 0 } else { *size as u8 };
        v.extend_from_slice(&[dim, dim, 0, 0, 1, 0, 32, 0]);
        v.extend_from_slice(&(png.len() as u32).to_le_bytes());
        v.extend_from_slice(&(offset as u32).to_le_bytes());
        offset += png.len();
    }
    for (_, png) in entries {
        v.extend_from_slice(png);
    }
    v
}

fn main() {
    let out = PathBuf::from(std::env::args().nth(1).expect("usage: icongen <output-dir>"));
    fs::create_dir_all(&out).expect("create output dir");

    let m = master();
    let mut pngs: Vec<(u32, Vec<u8>)> = Vec::new();
    for size in [256u32, 64, 48, 32, 16] {
        let img = resize_square(&m, size);
        pngs.push((size, encode_png(size, size, &img.px)));
    }

    fs::write(out.join("icon.ico"), make_ico(&pngs)).unwrap();
    let img512 = resize_square(&m, 512);
    fs::write(out.join("icon.png"), encode_png(512, 512, &img512.px)).unwrap();
    let img128 = resize_square(&m, 128);
    fs::write(out.join("128x128.png"), encode_png(128, 128, &img128.px)).unwrap();
    let img32 = resize_square(&m, 32);
    fs::write(out.join("32x32.png"), encode_png(32, 32, &img32.px)).unwrap();

    println!("icons written to {}", out.display());
}
