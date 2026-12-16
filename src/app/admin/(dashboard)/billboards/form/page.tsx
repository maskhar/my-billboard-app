// src/app/admin/(dashboard)/billboards/form/page.tsx
'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
// PERBAIKAN: Menambahkan 'Plus' di sini
import { ArrowLeft, Save, Loader2, Ruler, ExternalLink, X, History, RotateCcw } from 'lucide-react';
import ImageUpload from '@/components/ImageUpload';
import dynamic from 'next/dynamic';
import { useToast } from '@/components/ui/Toast';
import { angkaRupiah } from '@/lib/money';
import { tanggalRingkas } from '@/lib/tanggal';
import { sahStatusBillboard, sahStatusPublikasi } from '@/lib/tipe-billboard';
import type { BarisRiwayatBillboard, FormBillboard, OpsiFasilitas } from '@/lib/tipe-billboard';

type KolomTeksForm = 'title' | 'slug' | 'sku' | 'address' | 'type' | 'status' | 'publishStatus' | 'sizeH' | 'sizeW' | 'orientation' | 'sides' | 'lighting' | 'material' | 'smartsucoUrl' | 'streetViewPanoId' | 'streetViewHeading' | 'streetViewPitch' | 'streetViewFov';

// Endpoint detail backend (`billboards.service.ts` `findOne`) sudah
// JSON.parse kolom specs/includes/excludes/gallery sebelum dikirim, jadi bentuk
// datanya ARRAY, bukan string JSON. Fungsi ini menerima keduanya supaya form
// tidak pecah kalau bentuk datanya berubah. Perhatikan `[] || "[]"` selalu
// mengembalikan `[]` (array kosong itu truthy) lalu `JSON.parse([])` menjadi
// `JSON.parse("")` -> "Unexpected end of JSON input".
const LocationPicker = dynamic(() => import("@/components/LocationPicker"), {ssr:false,loading:()=>('<div className="flex h-[360px] w-full items-center justify-center rounded-xl border border-gray-200 bg-gray-50 text-gray-500">Memuat Peta...</div>')});

function toArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  if (value && typeof value === 'object') return [value];
  return [];
}

// Kolom lat/lng di Prisma bertipe Float (wajib). Input teks dan peta bisa
// menghasilkan string atau NaN, jadi selalu dinormalkan ke numberFinite
// supaya Leaflet tidak menerima [NaN, NaN] dan payload tidak ditolak backend.
const DEFAULT_LAT = -7.9666;
const DEFAULT_LNG = 112.6326;

function toCoord(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export default function BillboardFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const billboardId = searchParams.get('id');
  const toast = useToast();

  const [loading, setLoading] = useState(false);
  // Nilai awalnya diturunkan dari `billboardId`, bukan disetel lewat
  // `setFetching(true)` di dalam effect. Dua alasan: `setState` sinkron di dalam
  // effect memicu render berantai (react-hooks/set-state-in-effect), dan render
  // PERTAMA form edit dulu sempat menampilkan form kosong satu frame sebelum
  // "Loading..." — admin melihat kolom-kolom kosong dan sempat mengira datanya
  // hilang.
  const [fetching, setFetching] = useState(Boolean(billboardId));

  // Penghitung pemuatan ulang, satu-satunya alasan keberadaannya adalah
  // MENGGANTI dua `window.location.reload()` yang dulu ada di `handleRollback`
  // dan `handleSubmit`.
  //
  // `router.refresh()` tidak bisa dipakai di sini: halaman ini Client Component
  // dan datanya tidak datang dari Server Component mana pun — ia diambil oleh
  // `fetch` di dalam effect di bawah. `router.refresh()` hanya memuat ulang
  // Server Component, jadi ia tidak akan menyentuh effect itu sama sekali dan
  // form akan tetap menampilkan data sebelum rollback.
  //
  // Memuat ulang seluruh dokumen memang bekerja, tapi ia mengunduh kembali
  // seluruh bundel JS dan membuang state komponen lain di layout admin
  // (sidebar, notifikasi, koneksi chat). Menaikkan angka ini menjalankan ulang
  // effect-nya saja.
  const [pemuatanKe, setPemuatanKe] = useState(0);


  const [inputType, setInputType] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [historyList, setHistoryList] = useState<BarisRiwayatBillboard[]>([]);
  // Id riwayat yang pratinjaunya sedang diambil, BUKAN sebuah boolean.
  // Panel riwayat memuat sampai sepuluh tombol "Pulihkan"; satu boolean akan
  // membuat kesepuluhnya berputar sekaligus, dan admin tidak tahu baris mana
  // yang sedang ditunggunya.
  const [memuatPratinjau] = useState<string | null>(null);

  // DEFAULT DATA CHECKLIST
  const defaultAdminOptions: OpsiFasilitas[] = [
      { name: "Sewa Lahan / Konstruksi", included: true },
      { name: "Pengawasan Media / Maintenance", included: true },
      { name: "Biaya Cetak (1x)", included: true },
      { name: "Biaya Pasang (1x)", included: true },
      { name: "Pajak Reklame Pemda", included: true },
      { name: "Asuransi", included: false },
      { name: "Laporan Trafik (Smartsuco)", included: false },
      { name: "PPN 11%", included: false },
  ];

  const [form, setForm] = useState<FormBillboard>({
      title: '', slug: '', sku: '', address: '', type: 'Videotron',
      price: 0, lat: DEFAULT_LAT, lng: DEFAULT_LNG, 
      status: 'Available', publishStatus: 'DRAFT', mainImage: '',
      sizeH: '', sizeW: '', 
      orientation: 'Horizontal', sides: '1', lighting: 'Frontlight', material: 'Vinyl Backlight',
      smartsucoUrl: '',
      streetViewPanoId: '', streetViewHeading: '', streetViewPitch: '', streetViewFov: '',
      gallery: [], 
      adminOptions: defaultAdminOptions
  });

  useEffect(() => {
      if (billboardId) {
          fetch(`/api/proxy/billboards/${billboardId}/detail`)
            .then(async (res) => {
                if (!res.ok) {
                    const err = await res.json().catch(() => null);
                    const msg = Array.isArray(err?.message) ? err.message.join(', ') : (err?.message || `HTTP ${res.status}`);
                    throw new Error(msg);
                }
                return res.json();
            })
            .then(data => {
                if(data && data.id) {
                    const parsedGallery = toArray(data.gallery).filter((item): item is string => typeof item === 'string');
                    const dbIncludes = toArray(data.includes);
                    const parsedSpecs = toArray(data.specs).filter((item): item is { label: string; value: string } =>
                        typeof item === 'object' && item !== null && 'label' in item && typeof item.label === 'string' &&
                        'value' in item && typeof item.value === 'string');

                    let h = '', w = '', sides='1', mat='', orient='Horizontal', light='Frontlight';

                    const sizeSpec = parsedSpecs.find((s) => s.label === "Ukuran")?.value || "";
                    if(sizeSpec) { const parts = sizeSpec.replace(/m/g, '').split('x'); if(parts.length===2) { h=parts[0].trim(); w=parts[1].trim(); }}

                    const cariSpec = (kataKunci: string): string | undefined =>
                        parsedSpecs.find((s) => s.label.includes(kataKunci))?.value;

                    const sOrient = cariSpec("Layout");
                    if(sOrient) orient = sOrient;

                    const sLight = cariSpec("Penerangan");
                    if(sLight) light = sLight;

                    const sMat = cariSpec("Material");
                    if(sMat) mat = sMat;

                    const sSides = cariSpec("Tampilan")?.replace(' Sisi', '');
                    if(sSides) sides = sSides;

                    const mergedOptions: OpsiFasilitas[] = defaultAdminOptions.map(opt => ({
                        name: opt.name,
                        included: dbIncludes.includes(opt.name),
                    }));

                    // KOLOM DISALIN SATU PER SATU, bukan `{ ...prev, ...data }`.
                    //
                    // Spread mentah menyalin SELURUH jawaban API ke state form,
                    // dan state form itulah yang dikirim kembali sebagai payload
                    // POST. Artinya `history` — sepuluh baris riwayat lengkap
                    // dengan `snapshot` masing-masing — ikut menempuh perjalanan
                    // bolak-balik ke server pada setiap penyimpanan, bersama
                    // `createdAt`, `updatedAt`, `createdById`, dan setiap kolom
                    // baru yang nanti ditambahkan ke tabel Billboard. Route-nya
                    // memang mengabaikannya, tapi ukurannya nyata dan kolom baru
                    // apa pun menyeberang tanpa satu orang pun memutuskannya.
                    //
                    // `?? ''` bukan `|| ''`: keduanya sama untuk teks, tapi
                    // nilai kolom `null` (mis. `sku`, `smartsucoUrl`) memang
                    // harus menjadi string kosong agar input-nya tetap
                    // terkendali.
                    setForm((prev) => ({
                        ...prev,
                        title: data.title ?? '',
                        slug: data.slug ?? '',
                        sku: data.sku ?? '',
                        address: data.address ?? '',
                        type: data.type ?? prev.type,
                        // `price` datang sebagai TEKS: `Decimal` diserialisasi
                        // `res.json()` menjadi `"15000000"`, dan input bertipe
                        // number menolaknya diam-diam bila tidak diubah.
                        price: Number(data.price ?? 0) || 0,
                        lat: data.lat ?? prev.lat,
                        lng: data.lng ?? prev.lng,
                        // Nilai asing dari database tidak boleh masuk apa adanya:
                        // `<select>` yang nilainya tidak ada di antara `<option>`
                        // -nya kembali menjadi tak terkendali, dan tombol Simpan
                        // mengirim nilai yang ditolak 400 oleh route update.
                        status: sahStatusBillboard(data.status) ? data.status : prev.status,
                        publishStatus: sahStatusPublikasi(data.publishStatus)
                            ? data.publishStatus
                            : prev.publishStatus,
                        mainImage: data.mainImage ?? '',
                        smartsucoUrl: data.smartsucoUrl ?? '',
                        streetViewPanoId: data.streetViewPanoId ?? '',
                        streetViewHeading: data.streetViewHeading == null ? '' : String(data.streetViewHeading),
                        streetViewPitch: data.streetViewPitch == null ? '' : String(data.streetViewPitch),
                        streetViewFov: data.streetViewFov == null ? '' : String(data.streetViewFov),
                        gallery: parsedGallery,
                        adminOptions: mergedOptions,
                        sizeH: h, sizeW: w,
                        orientation: orient, lighting: light, material: mat, sides,
                    }));

                    if (Array.isArray(data.history)) setHistoryList(data.history);
                }
                setFetching(false);
            })
            .catch((err: unknown) => { alert("Gagal memuat data billboard: " + (err instanceof Error ? err.message : "Error tidak diketahui")); setFetching(false); });
      }
      // `toast` ikut di sini karena dipakai di atas. Nilainya dimemoisasi di
      // `ToastProvider`, jadi ia tidak pernah memicu effect ini berjalan ulang
      // dan pemuatan datanya tetap sekali per `billboardId`.
      //
      // `pemuatanKe` ada di sini justru SUPAYA effect ini berjalan ulang: itulah
      // pengganti `window.location.reload()`. Yang menaikkannya juga menyetel
      // `fetching` menjadi `true` lebih dulu, di dalam penangan klik — bukan di
      // sini — karena `setState` sinkron di dalam effect memicu render berantai
      // (react-hooks/set-state-in-effect).
  }, [billboardId, pemuatanKe]);

  const generateSlug = () => {
      if (!form.title) {
          // Dulu `return alert(...)`, yang memulangkan `undefined` milik `alert`
          // sebagai nilai fungsi ini. Kebetulan tidak ada yang membacanya, tapi
          // bentuknya membuat fungsi bertipe `void | undefined` tanpa alasan.
          toast.galat('Isi "Nama Billboard" dulu sebelum membuat slug.');
          return;
      }
      const clean = form.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
      setForm((p) => ({...p, slug: clean}));
  };

  const handleChange = (
      e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
      // `name` dipersempit ke kolom teks form, bukan `string` apa saja. Dengan
      // `any` sebuah `name="gallery"` yang salah tulis di JSX menimpa array
      // galeri dengan sebuah string, dan tombol Simpan menuliskannya ke
      // database — galerinya hilang tanpa satu pun galat.
      const { name, value } = e.target;
      setForm((p) => ({ ...p, [name as KolomTeksForm]: value } as FormBillboard));
  };

  const handleAdminCheck = (index: number) => {
      // Dulu: `[...form.adminOptions]` lalu `newOpts[index].included = !...`.
      // Salinan array-nya dangkal, jadi baris itu MEMUTASI objek opsi yang sama
      // yang masih dipegang state sebelumnya. Nilainya kebetulan benar di layar,
      // tapi React tidak lagi bisa membedakan state lama dan baru — dan
      // `form.adminOptions` dibaca di luar updater, sehingga dua klik cepat
      // membaca daftar yang sama.
      setForm((p) => ({
          ...p,
          adminOptions: p.adminOptions.map((opt, i) =>
              i === index ? { ...opt, included: !opt.included } : opt
          ),
      }));
  };

  const addGallery = (url: string) => {
      if(!url) return;
      setForm((p) => ({ ...p, gallery: [...p.gallery, url] }));
  };
  
  const removeGallery = (index: number) => setForm((p) => ({ ...p, gallery: p.gallery.filter((_, i) => i !== index) }));
  
  const handleRollback = async (historyItem: BarisRiwayatBillboard) => {
      if(!confirm("Rollback data?")) return;
      if(!session?.user?.email) return alert("Gagal: sesi admin tidak ditemukan. Silakan login ulang.");
      setLoading(true);
      const res = await fetch(`/api/proxy/billboards/rollback`, { 
        method: 'POST', 
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historyId: historyItem.id, adminEmail: session.user.email }),
      });
      setLoading(false);
      if (res.ok) { setFetching(true); setPemuatanKe((value) => value + 1); }
      else {
        const data = await res.json().catch(() => null);
        alert("Gagal rollback: " + (Array.isArray(data?.message) ? data.message.join(', ') : (data?.message || `Error tidak diketahui (HTTP ${res.status})`)));
      }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if(!session?.user?.email) {
      alert("Gagal: sesi admin tidak ditemukan. Silakan login ulang.");
      return;
    }

    setLoading(true);
    
    const packedSpecs = JSON.stringify([
          { label: "Ukuran", value: `${form.sizeH}m x ${form.sizeW}m` },
          { label: "Luas Area", value: `${(Number(form.sizeH) * Number(form.sizeW)).toFixed(1)} m²` },
          { label: "Layout / Orientasi", value: form.orientation },
          { label: "Tampilan", value: form.sides + " Sisi" },
          { label: "Jenis Penerangan", value: form.lighting },
          { label: "Material", value: form.material }
      ]);
      const includesList = form.adminOptions.filter((o)=>o.included).map((o)=>o.name);
      const excludesList = form.adminOptions.filter((o)=>!o.included).map((o)=>o.name);

      const payload = { 
          ...form, id: billboardId, adminEmail: session.user.email,
          lat: toCoord(form.lat, DEFAULT_LAT), lng: toCoord(form.lng, DEFAULT_LNG),
          specs: packedSpecs, includes: JSON.stringify(includesList), excludes: JSON.stringify(excludesList), gallery: form.gallery
      };

      const endpoint = billboardId ? `/api/proxy/billboards/${billboardId}` : `/api/proxy/billboards`;
      const method = billboardId ? 'PATCH' : 'POST';

      try {
          const res = await fetch(endpoint, { 
              method: method, 
              headers: {'Content-Type': 'application/json'}, 
              body: JSON.stringify(payload),
          });
          if(res.ok) { alert(billboardId ? "Data billboard berhasil diperbarui." : "Data billboard berhasil disimpan."); if(billboardId) { setFetching(true); setPemuatanKe((value) => value + 1); } else router.push('/admin/billboards'); }
          else { 
            const data = await res.json().catch(() => null);
            const msg = Array.isArray(data?.message) ? data.message.join(', ') : (data?.message || `Error tidak diketahui (HTTP ${res.status})`);
            alert("Gagal: " + msg); 
          }
      } catch { alert("Error server. Pastikan backend sedang berjalan."); }
      setLoading(false);
  }

  if(fetching) return <div className="p-10 text-center">Loading...</div>;

  return (
    <div className="max-w-7xl mx-auto pb-20 font-sans">
        <div className="flex items-center gap-4 mb-8">
            <button type="button" onClick={() => router.back()} className="p-2 hover:bg-gray-200 rounded-full transition"><ArrowLeft/></button>
            <div>
                <h1 className="text-2xl font-bold text-gray-800">{billboardId ? 'Edit & Audit' : 'Tambah Titik Baru'}</h1>
                <p className="text-gray-500 text-sm">Form data billboard & spesifikasi.</p>
            </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            
            <div className={`${billboardId ? 'lg:col-span-2' : 'lg:col-span-3'} space-y-6`}>
                <form onSubmit={handleSubmit} className="space-y-6">
                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
                        <h3 className="font-bold text-gray-800 border-b pb-3 mb-4">Informasi Dasar</h3>
                        <div className="grid grid-cols-1 gap-4">
                            <div><label className="text-xs font-bold text-gray-500 uppercase">Nama Billboard</label><input name="title" value={form.title} onChange={handleChange} className="w-full border rounded p-2.5 mt-1 font-bold text-lg" required /></div>
                            <div className='flex gap-2'><div className='flex-1'><label className="text-xs font-bold text-gray-500 uppercase">Slug URL</label><input name="slug" value={form.slug} onChange={handleChange} className="w-full border rounded p-2.5 mt-1 bg-blue-50/50" required /></div><button type="button" onClick={generateSlug} className="text-blue-600 text-xs mt-6 underline px-2">Auto</button></div>
                            <div><label className="text-xs font-bold text-gray-500 uppercase">Tipe Billboard</label><select name="type" value={form.type} onChange={handleChange} className="w-full border rounded p-2.5 mt-1 bg-white font-bold"><option value="Videotron">Videotron</option><option value="Baliho">Baliho</option><option value="Billboard">Billboard</option></select></div>
                            <div className="grid grid-cols-2 gap-2">
                                                                <div><label className="text-xs font-bold text-gray-500 uppercase">Status Ketersediaan</label><select name="status" value={form.status} onChange={handleChange} className="w-full border rounded p-2.5 mt-1 bg-white font-bold"><option value="Available">Available</option><option value="Booked">Booked</option></select></div>
                                <div><label className="text-xs font-bold text-gray-500 uppercase">Status Publikasi</label><select name="publishStatus" value={form.publishStatus} onChange={handleChange} className="w-full border rounded p-2.5 mt-1 bg-white font-bold"><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="ARCHIVED">Archived</option></select></div>
                            </div>
                            <div><label className="text-xs font-bold text-gray-500 uppercase">Alamat Lengkap</label><textarea name="address" value={form.address} onChange={handleChange} className="w-full border rounded p-2.5 mt-1 h-20" required /></div>
                        </div>
                    </div>

                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
                        <h3 className="font-bold text-gray-800 border-b pb-3 mb-4 flex gap-2"><Ruler size={18}/> Spesifikasi Teknis</h3>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                            <div><label className="text-[10px] font-bold text-gray-400 uppercase">Tinggi (m)</label><input type="number" name="sizeH" value={form.sizeH} onChange={handleChange} className="w-full border rounded p-2 font-bold" /></div>
                            <div><label className="text-[10px] font-bold text-gray-400 uppercase">Lebar (m)</label><input type="number" name="sizeW" value={form.sizeW} onChange={handleChange} className="w-full border rounded p-2 font-bold" /></div>
                            <div><label className="text-[10px] font-bold text-gray-400 uppercase">Sisi</label><select name="sides" value={form.sides} onChange={handleChange} className="w-full border rounded p-2 bg-white"><option value="1">1 Sisi</option><option value="2">2 Sisi</option><option value="3">3 Sisi</option></select></div>
                            <div><label className="text-[10px] font-bold text-gray-400 uppercase">Orientasi</label><select name="orientation" value={form.orientation} onChange={handleChange} className="w-full border rounded p-2 bg-white"><option>Vertical</option><option>Horizontal</option></select></div>
                        </div>
                        <div className='mb-4 grid grid-cols-2 gap-4'>
                             <div>
                                <label className="text-[10px] font-bold text-gray-400 uppercase">Penerangan</label>
                                <select name="lighting" value={form.lighting} onChange={handleChange} className="w-full border rounded p-2 bg-white mt-1">
                                    <option value="Frontlight">Frontlight</option>
                                    <option value="Backlight">Backlight</option>
                                    <option value="Videotron">Videotron / LED</option>
                                    <option value="Non-Light">Tidak Ada Lampu</option>
                                </select>
                             </div>
                             <div><label className="text-[10px] font-bold text-gray-400 uppercase">Material</label><input name="material" value={form.material} onChange={handleChange} className="w-full border rounded p-2 mt-1" /></div>
                        </div>
                        <div><label className="text-[10px] font-bold text-gray-400 uppercase flex gap-1 items-center mb-1"><ExternalLink size={12}/> Link Laporan Trafik</label><input name="smartsucoUrl" value={form.smartsucoUrl} onChange={handleChange} className="w-full border border-blue-100 bg-blue-50/50 rounded p-2 text-xs text-blue-700"/></div>
                        <div className="mt-4 border-t pt-4">
                            <label className="mb-2 block text-xs font-bold text-gray-500">Street View (opsional)</label>
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                                <label className="md:col-span-3 text-xs">Pano ID<input name="streetViewPanoId" value={form.streetViewPanoId} onChange={handleChange} className="mt-1 w-full rounded border p-2" /></label>
                                <label className="text-xs">Heading (0-360)<input type="number" min="0" max="360" step="0.01" name="streetViewHeading" value={form.streetViewHeading} onChange={handleChange} className="mt-1 w-full rounded border p-2" /></label>
                                <label className="text-xs">Pitch (-90 sampai 90)<input type="number" min="-90" max="90" step="0.01" name="streetViewPitch" value={form.streetViewPitch} onChange={handleChange} className="mt-1 w-full rounded border p-2" /></label>
                                <label className="text-xs">FOV (10-120)<input type="number" min="10" max="120" step="0.01" name="streetViewFov" value={form.streetViewFov} onChange={handleChange} className="mt-1 w-full rounded border p-2" /></label>
                            </div>
                        </div>
                    </div>

                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
                         <h3 className="font-bold text-gray-800 mb-3 text-sm">Fasilitas & Biaya</h3>
                         <div className="grid grid-cols-2 gap-x-8 gap-y-2 mb-6">
                            {form.adminOptions.map((opt, idx) => (
                                <label key={idx} className="flex items-center justify-between p-3 border rounded-lg cursor-pointer hover:bg-gray-50 transition group">
                                    <span className="text-sm font-medium text-gray-700">{opt.name}</span>
                                    <div className="flex items-center gap-2">
                                        <span className={`text-[10px] font-bold ${opt.included ? 'text-green-600' : 'text-red-500'}`}>{opt.included ? 'INCLUDE' : 'EXCLUDE'}</span>
                                        <input type="checkbox" checked={opt.included} onChange={()=>handleAdminCheck(idx)} className="w-5 h-5 accent-utero cursor-pointer" />
                                    </div>
                                </label>
                            ))}
                         </div>
                         
                         <div className='flex flex-col md:flex-row gap-6 border-t pt-4'>
                             <div className='md:w-1/2'>
                                <label className="text-xs font-bold text-gray-500 uppercase block mb-1">Harga Sewa / Bulan</label>
                                <input type="number" name="price" value={form.price} onChange={e=>setForm((p)=>({...p, price:Number(e.target.value)}))} className="w-full border rounded p-2.5 text-xl font-bold" required />
                                <div className='mt-2 flex gap-2'><input placeholder="Lat" name="lat" value={form.lat} onChange={handleChange} className="w-full border rounded p-2 text-xs"/><input placeholder="Lng" name="lng" value={form.lng} onChange={handleChange} className="w-full border rounded p-2 text-xs"/></div>
                             </div>
                             <div className='md:w-1/2'>
                                {inputType==='AUTO' ? <ImageUpload value={form.mainImage} onChange={(u)=>setForm((p)=>({...p,mainImage:u}))} label='Cover Image'/> : <input value={form.mainImage} onChange={e=>setForm((p)=>({...p,mainImage:e.target.value}))} className="w-full border p-2 text-xs"/>}
                                <button type='button' onClick={()=>setInputType(p=>p==='AUTO'?'MANUAL':'AUTO')} className="text-xs underline mt-1 text-gray-400">Switch Upload Mode</button>
                             </div>
                         </div>
                                                   <div className="mt-4 pt-4 border-t">
                             <label className="text-xs font-bold text-gray-500 uppercase mb-1 block">Lokasi Titik &mdash; Klik Peta atau Geser Marker</label>
                             <LocationPicker
                                value={{ lat: toCoord(form.lat, DEFAULT_LAT), lng: toCoord(form.lng, DEFAULT_LNG) }}
                                onChange={(loc:{ lat:number; lng:number }) => setForm((p) => ({ ...p, lat: loc.lat, lng: loc.lng }))}
                             />
                         </div>
                                                  <div className="mt-4 pt-4 border-t">
                             <label className="text-xs font-bold text-gray-500 uppercase mb-3 block">Galeri Tambahan</label>
                             <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-4">
                                 {form.gallery.map((url, i) => (
                                     <div key={i} className="relative aspect-square rounded-lg border-2 border-gray-200 overflow-hidden group">
                                         {/*
                                           `<img>` biasa, bukan `next/image`:
                                           URL galeri diisi admin — hasil widget
                                           Cloudinary atau ditempel manual — dan
                                           `remotePatterns` di next.config.ts
                                           hanya memuat tiga host. `next/image`
                                           melempar saat dijalankan untuk sumber
                                           di luar daftar itu, jadi satu URL host
                                           baru akan menjatuhkan seluruh form
                                           yang sedang diisi admin, beserta
                                           isinya.
                                         */}
                                         {/* eslint-disable-next-line @next/next/no-img-element */}
                                         <img src={url} alt={`Gambar galeri ${i + 1}`} className="w-full h-full object-cover"/>
                                         <button 
                                            type='button' 
                                            onClick={() => removeGallery(i)} 
                                            className="absolute top-1 right-1 bg-red-600 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                                            aria-label="Remove image"
                                         >
                                             <X size={12}/>
                                         </button>
                                     </div>
                                 ))}
                                 
                                 {/* Tombol Upload Baru */}
                                 <div className="aspect-square">
                                     <ImageUpload value="" onChange={addGallery} />
                                 </div>
                             </div>
                         </div>
                    </div>

                    <div className="flex justify-end gap-3 pt-4 border-t">
                        <button type='button' onClick={()=>router.back()} className="px-6 py-3 rounded-lg text-gray-600 font-bold hover:bg-gray-100 transition">Batal</button>
                        <button type='submit' disabled={loading} className="bg-utero hover:bg-red-700 text-white px-8 py-3 rounded-lg font-bold shadow-lg transition flex items-center gap-2">
                            {loading ? <Loader2 className="animate-spin"/> : <Save size={18}/>} Simpan Data
                        </button>
                    </div>
                </form>
            </div>

            {/* KOLOM KANAN: HISTORY (No changes) */}
            <div className="lg:col-span-1 space-y-4">
                 {billboardId && (
                     <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm h-full flex flex-col">
                        <div className="flex items-center gap-2 mb-4 border-b border-gray-100 pb-3">
                            <History size={18} className="text-gray-500"/><h3 className="font-bold text-gray-700 text-sm">Riwayat Revisi</h3>
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-3 custom-scrollbar max-h-[500px] pr-1">
                            {historyList.length === 0 ? <p className="text-xs text-gray-400 text-center italic py-4">Belum ada revisi.</p> :
                                historyList.map((log) => (
                                    <div key={log.id} className="bg-gray-50 p-3 rounded-lg border text-xs">
                                        <div className="flex justify-between font-bold text-gray-700 mb-1">
                                            <span>{log.changedBy?.name || "System"}</span>
                                            <span className="text-[10px] font-normal text-gray-400">{tanggalRingkas(log.archivedAt)}</span>
                                        </div>
                                        <p className="text-gray-500 mb-2 truncate">Harga lama: Rp {angkaRupiah(log.price)}</p>
                                        <button
                                            type="button"
                                            onClick={()=>handleRollback(log)}
                                            // Dinonaktifkan selama pratinjau MANA PUN sedang diambil,
                                            // bukan hanya pratinjau baris ini: dua permintaan yang
                                            // tumpang tindih membuka dialog kedua yang ditolak
                                            // `KonfirmasiProvider` (satu dialog pada satu waktu), jadi
                                            // klik kedua tampak tidak melakukan apa-apa.
                                            disabled={memuatPratinjau !== null || loading}
                                            className="text-blue-600 font-bold hover:underline flex gap-1 items-center disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
                                        >
                                            {memuatPratinjau === log.id
                                                ? <><Loader2 size={10} className="animate-spin"/> Menyiapkan…</>
                                                : <><RotateCcw size={10}/> Restore</>}
                                        </button>
                                    </div>
                                ))
                            }
                        </div>
                        <p className="text-[9px] text-center text-gray-300 mt-4">*Audit Log V1</p>
                     </div>
                 )}
            </div>
        </div>
    </div>
  );
}
