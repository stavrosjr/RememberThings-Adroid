import type { UKOccasionIconKey } from '../utils/ukOccasions';

interface OccasionIconProps {
  icon: UKOccasionIconKey;
  className?: string;
}

export function OccasionIcon({ icon, className = 'w-4 h-4' }: OccasionIconProps) {
  switch (icon) {
    case 'heart':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path
            d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
            className="stroke-rose-600 dark:stroke-rose-400"
          />
        </svg>
      );

    case 'pancakes':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Butter pat */}
          <rect
            x="9.5"
            y="4"
            width="5"
            height="2.5"
            rx="0.7"
            className="stroke-yellow-500 dark:stroke-yellow-300"
          />
          {/* Top pancake */}
          <ellipse
            cx="12"
            cy="9.2"
            rx="6.5"
            ry="2"
            className="stroke-amber-500 dark:stroke-amber-300"
          />
          {/* Middle pancake */}
          <path
            d="M5.5 12.4c0 1.1 2.9 2 6.5 2s6.5-.9 6.5-2"
            className="stroke-amber-600 dark:stroke-amber-400"
          />
          {/* Bottom pancake */}
          <path
            d="M5.5 15.6c0 1.1 2.9 2 6.5 2s6.5-.9 6.5-2"
            className="stroke-amber-700 dark:stroke-amber-500"
          />
          {/* Plate */}
          <path
            d="M3 19.5c2.2 1.2 15.8 1.2 18 0"
            className="stroke-stone-500 dark:stroke-stone-400"
          />
        </svg>
      );

    case 'daffodil':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* White top half border */}
          <path
            d="M3 12V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5"
            className="stroke-slate-400 dark:stroke-slate-300"
          />
          {/* Green bottom half border */}
          <path
            d="M3 12v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5"
            className="stroke-emerald-600 dark:stroke-emerald-400"
          />
          {/* Horizon ticks */}
          <path
            d="M3 12h2M19 12h2"
            className="stroke-emerald-600 dark:stroke-emerald-400"
          />
          {/* Red dragon outline */}
          <path
            d="M7.5 11l2-1.5 2 .5 1.8-2.2 2.2.8-.8 2.4 2 .5-1.5 2 .8 1.8M10 12.5l-1 3M13.2 13l.6 2.5"
            strokeWidth={1.75}
            className="stroke-red-600 dark:stroke-red-400"
          />
        </svg>
      );

    case 'mothering':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Stem & leaves */}
          <path
            d="M12 12v9M12 18c-3 0-5-1.5-5-4 2.5 0 4.5 1.5 5 4ZM12 16.5c3 0 5-1.5 5-4-2.5 0-4.5 1.5-5 4Z"
            className="stroke-emerald-600 dark:stroke-emerald-400"
          />
          {/* Tulip blossom */}
          <path
            d="M12 12c-3.5 0-5.5-2.4-5.5-6 1.8 0 3.2.8 4 2 .5-1.8 1-3 1.5-4 .5 1 1 2.2 1.5 4 .8-1.2 2.2-2 4-2 0 3.6-2 6-5.5 6Z"
            className="stroke-pink-600 dark:stroke-pink-400"
          />
        </svg>
      );

    case 'egg':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path
            d="M12 2.5C8 2.5 4.8 8.2 4.8 13.5a7.2 7.2 0 0 0 14.4 0C19.2 8.2 16 2.5 12 2.5Z"
            className="stroke-violet-600 dark:stroke-violet-400"
          />
          <path
            d="M5.4 13.5l2.2-2 2.2 2 2.2-2 2.2 2 2.2-2 2.2 2"
            className="stroke-amber-500 dark:stroke-amber-300"
          />
        </svg>
      );

    case 'father':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Collar */}
          <path
            d="M6 4h12l-2 4-4-2-4 2-2-4Z"
            className="stroke-slate-600 dark:stroke-slate-300"
          />
          {/* Tie knot & blade */}
          <path
            d="M10.5 6.5h3l-.8 2.5h-1.4l-.8-2.5ZM11.3 9l-1.8 8.5L12 21l2.5-3.5L12.7 9"
            className="stroke-sky-600 dark:stroke-sky-400"
          />
          {/* Diagonal stripe */}
          <path
            d="M10.4 13.8l3.2 1.4"
            className="stroke-amber-500 dark:stroke-amber-300"
          />
        </svg>
      );

    case 'ghost':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Stem */}
          <path
            d="M11 6.5c0-1.7.8-2.8 2-3.5"
            className="stroke-emerald-600 dark:stroke-emerald-400"
          />
          {/* Pumpkin outline */}
          <ellipse
            cx="12"
            cy="13.5"
            rx="8.5"
            ry="6.5"
            className="stroke-orange-600 dark:stroke-orange-400"
          />
          {/* Carved eyes & grin */}
          <path
            d="M8.2 12l1-1.5 1 1.5M13.8 12l1-1.5 1 1.5M8.5 15.5c1.5 1.4 5.5 1.4 7 0"
            strokeWidth={1.75}
            className="stroke-amber-500 dark:stroke-amber-300"
          />
        </svg>
      );

    case 'flame':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Flame */}
          <path
            d="M12 3c2 2.5 5 5.2 5 9a5 5 0 0 1-10 0c0-2 .8-3.8 2-5.2.2 1.3.9 2.2 1.7 2.4-.3-2.2.3-4.4 1.3-6.2Z"
            className="stroke-orange-600 dark:stroke-orange-400"
          />
          {/* Inner flame */}
          <path
            d="M12 10.5c1 1.2 1.8 2.2 1.8 3.5a1.8 1.8 0 0 1-3.6 0c0-1.1.7-2.3 1.8-3.5Z"
            className="stroke-amber-500 dark:stroke-amber-300"
          />
          {/* Crossed logs */}
          <path
            d="M5 20.5l14-2.5M19 20.5L5 18"
            className="stroke-amber-800 dark:stroke-amber-500"
          />
        </svg>
      );

    case 'remembrance':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* 4-petal poppy */}
          <path
            d="M12 6.2c1.8-2.4 6-1.8 6.4 1.5.3 1.8-.6 3-1.4 3.7 1.4.8 2.4 2.4 1.6 4.4-1 2.4-4.5 2.7-6.6.8-2.1 1.9-5.6 1.6-6.6-.8-.8-2 .2-3.6 1.6-4.4-.8-.7-1.7-1.9-1.4-3.7.4-3.3 4.6-3.9 6.4-1.5Z"
            className="stroke-red-600 dark:stroke-red-400"
          />
          {/* Dark centre */}
          <circle
            cx="12"
            cy="11.6"
            r="2.2"
            className="stroke-stone-800 dark:stroke-stone-200"
          />
          {/* Stem */}
          <path
            d="M12 17.5V22"
            className="stroke-emerald-600 dark:stroke-emerald-400"
          />
        </svg>
      );

    case 'tree':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Star */}
          <path
            d="M12 2v3M10.5 3.5h3"
            className="stroke-amber-500 dark:stroke-amber-300"
          />
          {/* Pine tiers */}
          <path
            d="m16.8 14.2 2.9 3.1a1 1 0 0 1-.7 1.7H5a1 1 0 0 1-.7-1.7l2.9-3.1h-.4a1 1 0 0 1-.7-1.7L9 9.2h-.3a1 1 0 0 1-.7-1.7L12 5.2l4 2.3a1 1 0 0 1-.7 1.7H15l2.9 3.3a1 1 0 0 1-.7 1.7h-.4Z"
            className="stroke-emerald-600 dark:stroke-emerald-400"
          />
          {/* Trunk */}
          <path
            d="M12 22v-3"
            className="stroke-amber-800 dark:stroke-amber-500"
          />
        </svg>
      );

    case 'clock-forward':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Clock dial arc with open top-right for clockwise arrow */}
          <path
            d="M21 12a9 9 0 1 1-3.2-6.9"
            className="stroke-amber-600 dark:stroke-amber-400"
          />
          {/* Clockwise arrow head */}
          <path
            d="M18 2v3.5h-3.5"
            className="stroke-amber-600 dark:stroke-amber-400"
          />
          {/* Hands pointing forward (+1h) */}
          <path
            d="M12 7v5l3 2"
            className="stroke-orange-500 dark:stroke-amber-300"
          />
        </svg>
      );

    case 'clock-back':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          {/* Clock dial arc with open top-left for anti-clockwise arrow */}
          <path
            d="M3 12a9 9 0 1 0 3.2-6.9"
            className="stroke-sky-600 dark:stroke-sky-400"
          />
          {/* Anti-clockwise arrow head */}
          <path
            d="M6 2v3.5h3.5"
            className="stroke-sky-600 dark:stroke-sky-400"
          />
          {/* Hands pointing back (-1h) */}
          <path
            d="M12 7v5l-3 2"
            className="stroke-indigo-500 dark:stroke-sky-300"
          />
        </svg>
      );

    case 'sparkles':
    default:
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path
            d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21"
            className="stroke-amber-500 dark:stroke-amber-300"
          />
          <path
            d="M5.6 5.6l2.5 2.5M15.9 15.9l2.5 2.5M18.4 5.6l-2.5 2.5M8.1 15.9l-2.5 2.5"
            className="stroke-indigo-500 dark:stroke-indigo-400"
          />
          <circle
            cx="12"
            cy="12"
            r="2"
            className="stroke-rose-500 dark:stroke-rose-400"
          />
        </svg>
      );
  }
}
