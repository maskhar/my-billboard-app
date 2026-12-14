export default function AksesDitolak({ keterangan }: { keterangan: string }) {
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center">
      <h1 className="text-lg font-bold text-red-700">Akses Ditolak</h1>
      <p className="mt-2 text-sm text-red-600">{keterangan}</p>
    </div>
  );
}
