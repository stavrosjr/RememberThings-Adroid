import React from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  actions,
  children,
}) => {
  return (
    <header className="mb-2 sm:mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <div className="min-w-0 flex items-baseline flex-wrap gap-x-3 gap-y-0.5">
        <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-stone-900 dark:text-stone-50 leading-tight">
          {title}
        </h1>
        {subtitle && (
          <div className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 tabular-nums leading-snug">
            {subtitle}
          </div>
        )}
        {children}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
          {actions}
        </div>
      )}
    </header>
  );
};
