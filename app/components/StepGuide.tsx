'use client';

import { useLanguage } from '../contexts/LanguageContext';

interface StepGuideProps {
  /** 1-based step number in the guided path. Omit for free pages. */
  step?: number;
  total?: number;
  title: string;
  hint?: string;
  nextHref?: string;
  nextLabel?: string;
}

/**
 * One line of guidance per page: where you are, what this page does,
 * and the single next action. Keeps the beginner path obvious.
 */
export default function StepGuide({
  step,
  total = 4,
  title,
  hint,
  nextHref,
  nextLabel,
}: StepGuideProps) {
  const { t, tf } = useLanguage();

  return (
    <div className="panel-flat flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
      <div className="min-w-0">
        {typeof step === 'number' && (
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[color:var(--accent)]">
            {tf('stepOf', { n: step, total })}
          </p>
        )}
        <h1 className="mt-0.5 truncate text-lg font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-xl">
          {title}
        </h1>
        {hint && <p className="mt-0.5 text-[12px] text-[color:var(--text-muted)]">{hint}</p>}
      </div>
      {nextHref && (
        <a href={nextHref} className="btn btn-primary btn-sm shrink-0 no-underline">
          {nextLabel ?? t('continueLabel')}
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      )}
    </div>
  );
}
