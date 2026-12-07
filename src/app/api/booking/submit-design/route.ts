// src/app/api/booking/submit-design/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { BookingStatus } from "@/lib/enum-guard";
import { pesanTransisiDitolak, transisiSah } from "@/lib/transisi-status";
import { urlBuktiSah } from "@/lib/url-bukti";

/**
 * Status yang menampilkan tombol unggah desain di `BookingCard`:
 * `PAID_CONFIRMED` (pertama kali) dan `DESIGN_RECEIVED` (kirim ulang).
 *
 * `PENDING_PAYMENT` sengaja TIDAK ada di sini walau `TRANSISI_SAH` mengizinkan
 * lompatan ke `DESIGN_RECEIVED`: UI tidak pernah menampilkan tombol unggah
 * sebelum pembayaran dikonfirmasi, dan menerimanya berarti membuka jalur yang
 * tidak terlihat sama sekali di layar pembeli.
 */
const STATUS_BOLEH_KIRIM_DESAIN: readonly BookingStatus[] = [
  BookingStatus.PAID_CONFIRMED,
  BookingStatus.DESIGN_RECEIVED,
];

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ message: "Login dulu" }, { status: 401 });

    const body = await req.json().catch(() => null);
    if (typeof body !== "object" || body === null) {
      return NextResponse.json({ message: "Data permintaan tidak valid." }, { status: 400 });
    }

    const { orderId, designUrl } = body as { orderId?: unknown; designUrl?: unknown };

    if (typeof orderId !== "string" || orderId.trim() === "") {
      return NextResponse.json({ message: "Pesanan tidak valid." }, { status: 400 });
    }

    // Hanya URL yang layak dirender yang boleh disimpan: `http:`/`https:`
    // (mis. tautan Drive/Canva) atau jalur hasil unggahan aplikasi ini.
    // `javascript:`, `data:`, dan `//host` ditolak sebelum menyentuh database.
    const urlDesain = urlBuktiSah(designUrl);
    if (!urlDesain) {
      return NextResponse.json(
        {
          message:
            "Tautan desain tidak sah. Unggah berkas lewat tombol Upload, atau tempel tautan http/https yang benar.",
        },
        { status: 400 }
      );
    }

    // Kepemilikan diperiksa di sini supaya pesan penolakannya jelas dan
    // pemeriksaan status/designOption di bawah berlaku pada pesanan yang benar.
    const order = await prisma.booking.findUnique({
      where: { id: orderId },
      select: { userId: true, status: true, designOption: true },
    });

    if (!order || order.userId !== session.user.id) {
      return NextResponse.json({ message: "Pesanan tidak ditemukan" }, { status: 404 });
    }

    if (order.designOption === "service") {
      return NextResponse.json(
        {
          message:
            "Pesanan ini menggunakan jasa desain, jadi materi desain tidak perlu diunggah. Tim kami yang menyiapkannya.",
        },
        { status: 400 }
      );
    }

    if (!STATUS_BOLEH_KIRIM_DESAIN.includes(order.status)) {
      return NextResponse.json(
        {
          message:
            `Desain tidak bisa dikirim pada status ${order.status}. ` +
            `Unggahan hanya dibuka saat pesanan berstatus PAID_CONFIRMED atau DESIGN_RECEIVED.`,
        },
        { status: 409 }
      );
    }

    if (!transisiSah(order.status, BookingStatus.DESIGN_RECEIVED)) {
      return NextResponse.json(
        { message: pesanTransisiDitolak(order.status, BookingStatus.DESIGN_RECEIVED) },
        { status: 409 }
      );
    }

    // `status` ikut disyaratkan di `where` agar dua permintaan bersamaan tidak
    // sama-sama lolos pemeriksaan di atas lalu saling menimpa. `updateMany`
    // dipakai karena `update()` hanya menerima kolom unik pada `where`.
    const { count } = await prisma.booking.updateMany({
      where: { id: orderId, userId: session.user.id, status: order.status },
      data: {
        designFileUrl: urlDesain,
        status: BookingStatus.DESIGN_RECEIVED,
        designStatus: "PENDING_REVIEW",
        designRejectionReason: null,
      },
    });

    if (count === 0) {
      return NextResponse.json(
        { message: "Status pesanan sudah berubah. Muat ulang halaman lalu coba lagi." },
        { status: 409 }
      );
    }

    return NextResponse.json({ message: "Desain Berhasil Dikirim" });
  } catch {
    return NextResponse.json({ message: "Gagal" }, { status: 500 });
  }
}
