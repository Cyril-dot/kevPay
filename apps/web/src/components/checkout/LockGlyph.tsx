"use client";

/** The lock on the payer pages' header — shared by the hosted
    checkout page and the payment-link page so their chrome stays
    identical. */
export function LockGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" className="text-gray-900" aria-hidden="true">
      <rect x="4.5" y="10" width="15" height="10" rx="2.2" stroke="currentColor" strokeWidth="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="15" r="1.6" fill="currentColor" />
    </svg>
  );
}
