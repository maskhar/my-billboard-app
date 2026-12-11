import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { adalahPengelola } from '@/lib/gerbang-peran';
import { writeFile, mkdir, unlink } from 'fs/promises';
import { extname, join } from 'path';
import { randomUUID } from 'crypto';

type RouteContext = { params: Promise<{ id: string }> };

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'] as const;
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function magicBytesValid(mime: string, bytes: Uint8Array): boolean {
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 137 &&
      bytes[1] === 80 &&
      bytes[2] === 78 &&
      bytes[3] === 71 &&
      bytes[4] === 13 &&
      bytes[5] === 10 &&
      bytes[6] === 26 &&
      bytes[7] === 10
    );
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 82 &&
      bytes[1] === 73 &&
      bytes[2] === 70 &&
      bytes[3] === 70 &&
      bytes[8] === 87 &&
      bytes[9] === 69 &&
      bytes[10] === 66 &&
      bytes[11] === 80
    );
  }
  return false;
}

export async function POST(req: Request, context: RouteContext) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Sesi tidak valid atau sudah berakhir. Silakan login ulang.' }, { status: 401 });
  }

  const { id } = await context.params;

  // Samakan dengan assertCanManage di backend/src/users/users.controller.ts:
  // boleh mengubah milik sendiri, atau admin (ADMIN/SUPER_ADMIN).
  const isAdmin = adalahPengelola(session.user.role);
  if (session.user.id !== id && !isAdmin) {
    return NextResponse.json({ message: 'Anda hanya dapat mengubah foto profil sendiri.' }, { status: 403 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ message: 'Data formulir tidak valid.' }, { status: 400 });
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ message: 'Pilih foto profil terlebih dahulu.' }, { status: 400 });
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json({ message: 'Foto maksimal 5 MB.' }, { status: 400 });
  }

  const mime = file.type;
  if (!ACCEPTED.includes(mime as (typeof ACCEPTED)[number])) {
    return NextResponse.json({ message: 'Foto harus JPG, PNG, atau WebP.' }, { status: 400 });
  }

  const ext = extname(file.name).toLowerCase();
  if (!EXT_BY_MIME[mime] || EXT_BY_MIME[mime] !== ext) {
    return NextResponse.json({ message: 'Format dan ekstensi foto tidak cocok.' }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!magicBytesValid(mime, bytes)) {
    return NextResponse.json({ message: 'Isi file bukan gambar yang valid.' }, { status: 400 });
  }

  // Catatan produksi: file yang ditulis ke public/ saat runtime tidak disajikan oleh
  // `next start` produksi. Penyelesaiannya ditunda (storage eksternal/volume).
  const filename = `${randomUUID()}${EXT_BY_MIME[mime]}`;
  const directory = join(process.cwd(), 'public', 'uploads', 'designs', 'profiles');
  const filePath = join(directory, filename);
  const url = `/uploads/designs/profiles/${filename}`;

  try {
    await mkdir(directory, { recursive: true });
    await writeFile(filePath, Buffer.from(bytes), { flag: 'wx' });
    await prisma.user.update({ where: { id }, data: { image: url } });
    return NextResponse.json({ url });
  } catch (error) {
    await unlink(filePath).catch(() => undefined);
    console.error('[profile-image] Gagal menyimpan foto profil:', error);
    return NextResponse.json({ message: 'Foto profil gagal disimpan.' }, { status: 500 });
  }
}
