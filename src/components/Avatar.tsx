'use client';

import { useState } from 'react';
import { User as UserIcon } from 'lucide-react';

type AvatarProps = {
  src?: string | null;
  name?: string | null;
  size?: number;
  className?: string;
};

export default function Avatar({ src, name, size = 64, className }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc !== null && failedSrc === (src ?? null);

  const inisial = name?.trim()?.charAt(0)?.toUpperCase();
  const alt = name?.trim() ? name : 'Foto profil';

  return (
    <div
      className={`relative inline-flex items-center justify-center overflow-hidden rounded-full bg-gradient-to-tr from-gray-700 to-gray-900 text-2xl font-bold text-white shadow-md flex-shrink-0 ${className ?? ''}`}
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.4)) }}
    >
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailedSrc(src ?? null)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : inisial ? (
        <span aria-hidden="true">{inisial}</span>
      ) : (
        <UserIcon size={Math.max(12, Math.round(size * 0.5))} aria-hidden="true" />
      )}
    </div>
  );
}
