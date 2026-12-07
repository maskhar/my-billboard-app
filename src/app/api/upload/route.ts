// src/app/api/upload/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimitHeaders } from "@/lib/rate-limit";
import { peranBoleh, PERAN_UNGGAH_STAF } from "@/lib/gerbang-peran";
import { writeFile, mkdir } from "fs/promises";
import { randomUUID } from "crypto";
import path from "path";

const BATAS_UNGGAH = 10;
const JENDELA_UNGGAH_MS = 15 * 60 * 1000;
const MAX_BYTES = 10 * 1024 * 1024;

// Ekstensi yang diizinkan HARUS cocok dengan MIME yang dikirim. Jangan percaya
// salah satu saja: `file.type` berasal dari client, dan nama file juga bisa
// dipalsukan. Dengan mencocokkan keduanya, file `.html`/`.svg` yang dikirim
// sebagai `image/png` tidak bisa lolos lalu disajikan sebagai HTML di origin
// yang sama (stored XSS). Daftar ekstensi ini sama dengan ALLOWED_EXT di
// backend/src/uploads/uploads.controller.ts.
const ALLOWED_EXT_BY_MIME: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'application/pdf': ['.pdf'],
};

// Magic number tiap format. MIME dari client (`file.type`) mudah dipalsukan,
// jadi isi berkas ikut diperiksa agar tipe yang diklaim benar-benar cocok.
function cocokkanTandaTangan(buffer: Buffer, mime: string): boolean {
  if (buffer.length < 12) return false;

  switch (mime) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return buffer.subarray(0, 4).toString('ascii') === 'RIFF'
        && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'application/pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    default:
      return false;
  }
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ message: "Login dulu" }, { status: 401 });

  const isStaf = peranBoleh(PERAN_UNGGAH_STAF, session.user.role);

  // Diperiksa SEBELUM `req.formData()`: membaca body berarti menerima 10 MB ke
  // memori proses, jadi menolak setelahnya tidak menghemat apa pun.
  const batas = rateLimit({
    key: `unggah:${session.user.id}`,
    limit: BATAS_UNGGAH,
    windowMs: JENDELA_UNGGAH_MS,
  });

  if (!batas.success) {
    return NextResponse.json(
      { message: `Terlalu banyak unggahan. Coba lagi dalam ${batas.retryAfterSeconds} detik.` },
      { status: 429, headers: rateLimitHeaders(BATAS_UNGGAH, batas) }
    );
  }

  try {
      const formData = await req.formData();
      const file = formData.get("file") as File;
      const orderId = formData.get("orderId") as string | null; // Opsional

      if (!file) return NextResponse.json({ message: "Data tidak lengkap" }, { status: 400 });
      
      // Limit 10MB
      if (file.size > MAX_BYTES) return NextResponse.json({ message: "File terlalu besar (Max 10MB)" }, { status: 400 });
      if (file.size === 0) return NextResponse.json({ message: "File kosong" }, { status: 400 });

      // Validasi ekstensi + MIME: keduanya harus diizinkan DAN saling cocok.
      const ext = path.extname(file.name).toLowerCase();
      const allowedExts = ALLOWED_EXT_BY_MIME[file.type];
      if (!allowedExts || !allowedExts.includes(ext)) {
          return NextResponse.json(
              { message: "Format harus Gambar (JPG/JPEG/PNG/WEBP) atau PDF" },
              { status: 400 }
          );
      }

      // Buat Buffer
      const buffer = Buffer.from(await file.arrayBuffer());

      // Pemeriksaan ulang ukuran setelah berkas benar-benar dibaca; `file.size`
      // berasal dari client dan bisa berbeda dari isi sebenarnya.
      if (buffer.length > MAX_BYTES) {
          return NextResponse.json({ message: "File terlalu besar (Max 10MB)" }, { status: 400 });
      }

      if (!cocokkanTandaTangan(buffer, file.type)) {
          return NextResponse.json({ message: "Isi file tidak cocok dengan formatnya" }, { status: 400 });
      }

      // Bila orderId disertakan, pastikan order itu memang milik pemanggil
      // (atau pemanggil adalah staf).
      if (typeof orderId === 'string' && orderId !== "") {
        const order = await prisma.booking.findUnique({
          where: { id: orderId },
          select: { userId: true },
        });
        if (!order) return NextResponse.json({ message: "Order tidak ditemukan" }, { status: 404 });
        if (order.userId !== session.user.id && !isStaf) {
          return NextResponse.json({ message: "Order ini bukan milik Anda" }, { status: 403 });
        }
      } else if (!isStaf) {
        // Tanpa orderId (mis. foto cover/galeri billboard, bukti tayang): hanya
        // staf yang boleh mengunggah. Pemanggil pengguna biasa selalu menyertakan
        // orderId, sehingga tidak ada jalur sah yang kehilangan akses.
        return NextResponse.json({ message: "Akses ditolak: unggahan umum hanya untuk staf." }, { status: 403 });
      }

      // Nama file acak; ekstensinya diturunkan dari MIME yang sudah lolos
      // validasi, bukan dari nama asli kiriman client. Tidak ada bagian nama
      // dari input pengguna, sehingga path traversal dan penimpaan berkas tidak
      // mungkin terjadi.
      const filename = `${randomUUID()}${allowedExts[0]}`;
      
      // Simpan di public/uploads/designs
      const uploadDir = path.join(process.cwd(), "public/uploads/designs");
      await mkdir(uploadDir, { recursive: true });
      const filePath = path.join(uploadDir, filename);

      await writeFile(filePath, buffer);

      return NextResponse.json(
          { url: `/uploads/designs/${filename}` },
          { headers: rateLimitHeaders(BATAS_UNGGAH, batas) }
      );

  } catch (error) {
      console.error('[upload] Gagal upload:', error);
      return NextResponse.json({ message: "Gagal Upload" }, { status: 500 });
  }
}
