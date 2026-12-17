import React from 'react';
import clsx from 'clsx';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'line' | 'accent' | 'danger';
  fullWidth?: boolean;
  loading?: boolean;
}

// 押せるボタン: 色＋下にふちの影。押すと沈む（index.css の .btn-*）
export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  fullWidth = false,
  loading = false,
  disabled,
  className,
  ...props
}) => {
  const variantStyles = {
    primary: 'btn-blue',
    secondary: 'btn-white',
    line: 'btn-line',
    accent: 'btn-sun',
    danger: 'btn-red',
  };

  return (
    <button
      className={clsx(variantStyles[variant], fullWidth && 'w-full', className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading && (
        <div className="w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
      )}
      {children}
    </button>
  );
};
