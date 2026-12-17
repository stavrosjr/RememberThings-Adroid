import React from 'react';
import { AlertTriangle, RotateCcw, X } from 'lucide-react';
import { FIREBASE_DATABASE_ID, FIREBASE_PROJECT_ID } from '../lib/firebase';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  variant?: 'page' | 'section' | 'modal';
  scopeLabel?: string;
  resetKey?: string | number | boolean;
  onDismiss?: () => void;
  dismissLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isQuotaError: boolean;
  isReadQuotaError: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isQuotaError: false,
      isReadQuotaError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || 'An unexpected error occurred.';
    let friendly = raw;
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string') {
        friendly = parsed.error;
      }
    } catch {
      // keep raw message
    }
    const isQuotaError = friendly.includes('Quota exceeded');
    const isReadQuotaError = friendly.includes(
      'Free daily read units per project (free tier database)'
    );
    return {
      hasError: true,
      errorMessage: friendly,
      isQuotaError,
      isReadQuotaError,
    };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.handleReset();
    }
  }

  componentDidCatch(error: Error) {
    console.error('RememberThings ErrorBoundary caught:', error);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleReset = () => {
    this.setState({
      hasError: false,
      errorMessage: '',
      isQuotaError: false,
      isReadQuotaError: false,
    });
  };

  handleDismiss = () => {
    this.handleReset();
    this.props.onDismiss?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { variant = 'page', scopeLabel, onDismiss, dismissLabel } = this.props;
    const upgradeUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIREBASE_DATABASE_ID}/data?openUpgradeDialog=true`;

    const heading = this.state.isQuotaError
      ? 'Daily database quota reached'
      : scopeLabel
        ? `${scopeLabel} ran into an error`
        : 'Something went wrong';

    const subtitle = this.state.isQuotaError
      ? 'Your Firestore free-tier daily quota has been reached. Quota resets tomorrow, or you can view plan details in Firebase.'
      : variant === 'section'
        ? 'This section could not be displayed cleanly. Your data is safe — try again or switch tabs.'
        : variant === 'modal'
          ? 'This dialog ran into a problem. Close it to keep using the rest of the app.'
          : 'RememberThings ran into a problem syncing your family diary. Try refreshing the page or retrying your last action.';

    const card = (
      <div className="w-full max-w-md bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h1 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                {heading}
              </h1>
              <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                {subtitle}
              </p>
            </div>
          </div>
          {onDismiss && variant === 'modal' && (
            <button
              type="button"
              onClick={this.handleDismiss}
              aria-label="Close"
              className="p-2 -mr-1.5 -mt-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {this.state.isReadQuotaError ? (
          <p className="text-xs text-stone-500 dark:text-stone-400">
            <a
              href={upgradeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-800 dark:text-brand-300 underline hover:opacity-80"
            >
              Open database upgrade options in Firebase Console
            </a>
          </p>
        ) : this.state.isQuotaError ? (
          <p className="text-xs text-stone-500 dark:text-stone-400">
            <a
              href="https://firebase.google.com/pricing#cloud-firestore"
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-800 dark:text-brand-300 underline hover:opacity-80"
            >
              View Spark plan Enterprise edition quota details
            </a>
          </p>
        ) : (
          <div className="text-xs text-stone-500 dark:text-stone-400 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-3 break-words">
            {this.state.errorMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          {variant === 'page' ? (
            <>
              <button
                type="button"
                onClick={this.handleReload}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 rounded-xl transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Reload page
              </button>
              <button
                type="button"
                onClick={onDismiss ? this.handleDismiss : this.handleReset}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                {dismissLabel || 'Dismiss'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 rounded-xl transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Try again
              </button>
              {onDismiss ? (
                <button
                  type="button"
                  onClick={this.handleDismiss}
                  className="px-4 py-2 min-h-[40px] text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                >
                  {dismissLabel || 'Close'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="px-4 py-2 min-h-[40px] text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                >
                  Reload page
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );

    if (variant === 'modal') {
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))] bg-stone-950/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          {card}
        </div>
      );
    }

    if (variant === 'section') {
      return <div className="py-10 flex items-center justify-center px-2">{card}</div>;
    }

    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#FDFBF5] dark:bg-[#0D1422] p-6 pt-safe pb-safe">
        {card}
      </div>
    );
  }
}
