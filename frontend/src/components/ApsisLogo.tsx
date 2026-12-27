import React from "react";

export function ApsisLogo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
    >
      <rect width="64" height="64" rx="16" fill="#00D632" />
      {/* Gaussian Bell Curve */}
      <path
        d="M 11 46 C 19 46, 23 18, 32 18 C 41 18, 45 46, 53 46"
        stroke="#000000"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      {/* Tilted Orbital Ring */}
      <path
        d="M 39 24 C 49 22, 52 28, 45 34 C 38 40, 22 43, 15 40 C 11 38, 14 33, 21 30"
        stroke="#000000"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
