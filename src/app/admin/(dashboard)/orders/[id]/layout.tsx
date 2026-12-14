import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { peranBoleh, PERAN_PENGELOLA } from '@/lib/gerbang-peran';
import AksesDitolak from '@/app/admin/_components/AksesDitolak';

export default async function OrderDetailLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/admin/login');

  if (!peranBoleh(PERAN_PENGELOLA, session.user?.role)) {
    return (
      <AksesDitolak keterangan="Rincian pesanan memuat data pembeli, jadi hanya dapat dibuka pengelola." />
    );
  }

  return children;
}
