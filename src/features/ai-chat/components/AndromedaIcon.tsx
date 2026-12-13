import type { SVGProps } from 'react';

/**
 * Minimalist geometric Andromeda / spiral galaxy icon for Nexus AI.
 */
export function AndromedaIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {/* Opposing spiral arms */}
      <path d="M12 12c-1.8-2.2-0.5-5.6 2.5-6.6 3.7-1.2 7.2 1.8 6.8 5.8-.3 3.2-2.7 5.8-5.8 6.8" />
      <path d="M12 12c1.8 2.2.5 5.6-2.5 6.6-3.7 1.2-7.2-1.8-6.8-5.8.3-3.2 2.7-5.8 5.8-6.8" />
      {/* Subtle tilted orbital ring halo */}
      <ellipse
        cx="12"
        cy="12"
        rx="8.4"
        ry="3.1"
        transform="rotate(-28 12 12)"
        strokeOpacity="0.45"
        strokeWidth={1.2}
      />
      {/* Glowing galactic core */}
      <circle cx="12" cy="12" r="2.2" strokeOpacity="0.45" strokeWidth={1.2} />
      <circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" />
      {/* Tiny accent stars */}
      <circle cx="18.8" cy="5.5" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="5.2" cy="18.4" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="4.6" cy="7.2" r="0.65" fill="currentColor" stroke="none" opacity="0.75" />
    </svg>
  );
}
