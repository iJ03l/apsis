import React from "react";

export function ApsisLogo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
    >
      <defs>
        <linearGradient id="apsisGrad" x1="8" y1="48" x2="56" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="65%" stopColor="#67e8f9" />
          <stop offset="100%" stopColor="#ffffff" />
        </linearGradient>
        <filter id="apsisGlow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect width="64" height="64" rx="14" fill="#09090B" />
      <g filter="url(#apsisGlow)">
        {/* Gaussian Bell Curve */}
        <path
          d="M 10 48 C 18 48, 23 16, 32 16 C 41 16, 46 48, 54 48"
          stroke="url(#apsisGrad)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Tilted Orbital Ring */}
        <path
          d="M 38 22 C 49 20, 53 26, 46 33 C 39 40, 22 44, 15 41 C 10 39, 13 33, 21 29"
          stroke="url(#apsisGrad)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
