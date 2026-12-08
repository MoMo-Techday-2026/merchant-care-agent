import { genderOf, type Gender } from '../lib/gender';

const TITLE: Record<Gender, string> = { female: 'Chủ cửa hàng: nữ', male: 'Chủ cửa hàng: nam', unknown: 'Chủ cửa hàng' };

/** A small drawn portrait of the shop owner (nữ / nam; a plain silhouette when the data does not say). */
export default function OwnerAvatar({ salutation, ownerName, size = 32 }: { salutation?: string | null; ownerName?: string | null; size?: number }) {
  const g = genderOf(salutation, ownerName);
  return <span className={`owner-avatar ${g}`} title={TITLE[g]} role="img" aria-label={TITLE[g]} style={{ width: size, height: size }}>
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      {g === 'female' ? <>
        <path d="M9 22c0-9 4.5-14 11-14s11 5 11 14v9H9z" fill="#5B3A29"/>{/* long hair behind */}
        <path d="M7 40c0-7.5 5.8-12 13-12s13 4.5 13 12z" fill="#F06AA9"/>{/* top */}
        <rect x="17" y="23" width="6" height="6" rx="2" fill="#F2C3A0"/>
        <ellipse cx="20" cy="18" rx="7.2" ry="8" fill="#F8D4B4"/>
        <path d="M12.6 17.5C13 11.5 16 9.5 20 9.5s7.3 2.3 7.4 8c-3.4-.4-6.6-2-8.4-4.6-1.3 2.4-3.6 4-6.4 4.6z" fill="#6B4430"/>{/* fringe */}
        <circle cx="17.3" cy="19" r=".9" fill="#3B2A22"/><circle cx="22.7" cy="19" r=".9" fill="#3B2A22"/>
        <path d="M18.3 22.4q1.7 1.2 3.4 0" stroke="#C9567E" strokeWidth="1" fill="none" strokeLinecap="round"/>
      </> : g === 'male' ? <>
        <path d="M7 40c0-7.5 5.8-12 13-12s13 4.5 13 12z" fill="#3F8FED"/>{/* shirt */}
        <path d="M17 28l3 3.5 3-3.5" fill="#fff"/>{/* collar */}
        <rect x="17" y="23" width="6" height="6" rx="2" fill="#E9B48F"/>
        <ellipse cx="20" cy="18.5" rx="7" ry="7.8" fill="#F3C9A6"/>
        <path d="M12.8 17.5c-.6-5.6 2.8-9 7.4-9 4.8 0 7.6 3.2 7 9-.6-2.4-1.6-3.6-3-4.2-2.6 1.2-6.6 1.3-9.4.3-1.1.7-1.8 2-2 3.9z" fill="#2E2A28"/>{/* short hair */}
        <circle cx="17.3" cy="19.2" r=".9" fill="#2E2A28"/><circle cx="22.7" cy="19.2" r=".9" fill="#2E2A28"/>
        <path d="M18.3 22.6q1.7 1 3.4 0" stroke="#A0634A" strokeWidth="1" fill="none" strokeLinecap="round"/>
      </> : <>
        <circle cx="20" cy="16" r="7" fill="#B8B8C4"/>
        <path d="M7 40c0-7.5 5.8-12 13-12s13 4.5 13 12z" fill="#B8B8C4"/>
      </>}
    </svg>
  </span>;
}
