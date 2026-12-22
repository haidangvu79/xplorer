import React from 'react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = ({ className = '', ...props }: InputProps) => {
  return (
    <input
      className={`flex h-10 w-full rounded-md border border-xp-border bg-xp-field px-3 py-2 text-sm text-xp-text ring-offset-xp-bg file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-xp-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    />
  );
};
