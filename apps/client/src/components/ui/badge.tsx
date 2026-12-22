import React from 'react';

interface BadgeProps {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning';
  className?: string;
  children: React.ReactNode;
}

export const Badge = ({ variant = 'default', className = '', children }: BadgeProps) => {
  const baseClasses =
    'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-xp-focus focus:ring-offset-2 focus:ring-offset-xp-bg';

  // Meaning colours sit on a light tint of themselves, which keeps the text above 4.5:1.
  const variantClasses = {
    default: 'bg-xp-surface-light text-xp-text',
    secondary: 'bg-xp-surface-light text-xp-text-secondary',
    destructive: 'bg-xp-red/[0.08] text-xp-red',
    outline: 'border border-xp-border text-xp-text',
    success: 'bg-xp-green/[0.08] text-xp-green',
    warning: 'bg-xp-yellow/[0.08] text-xp-yellow',
  };

  return (
    <span className={`${baseClasses} ${variantClasses[variant]} ${className}`}>{children}</span>
  );
};
