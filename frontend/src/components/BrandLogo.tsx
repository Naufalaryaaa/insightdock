export function BrandLogo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="8"
        fill="#09090B"
        stroke="#27272A"
        strokeWidth="1.5"
      />
      <rect x="7.5" y="17.5" width="3.5" height="6.5" rx="1.2" fill="#FFFFFF" />
      <rect x="13" y="13" width="3.5" height="11" rx="1.2" fill="#FFFFFF" />
      <rect x="18.5" y="9" width="3.5" height="15" rx="1.2" fill="#3B82F6" />
      <circle cx="24.5" cy="9.5" r="2" fill="#60A5FA" />
    </svg>
  );
}
