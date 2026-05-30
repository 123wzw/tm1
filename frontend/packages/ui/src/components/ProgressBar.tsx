import React from 'react';

export interface ProgressBarProps {
  progress: number;
  total?: number;
  current?: number;
  showLabel?: boolean;
  showPercentage?: boolean;
  variant?: 'default' | 'success' | 'warning' | 'danger';
  height?: 'sm' | 'md' | 'lg';
  className?: string;
}

const VARIANT_COLORS = {
  default: 'bg-blue-600',
  success: 'bg-green-600',
  warning: 'bg-yellow-500',
  danger: 'bg-red-600',
};

const HEIGHT_CLASSES = {
  sm: 'h-1',
  md: 'h-2',
  lg: 'h-4',
};

export const ProgressBar: React.FC<ProgressBarProps> = ({
  progress,
  total,
  current,
  showLabel = false,
  showPercentage = true,
  variant = 'default',
  height = 'md',
  className = '',
}) => {
  const clampedProgress = Math.min(100, Math.max(0, progress));
  const colorClass = VARIANT_COLORS[variant];
  const heightClass = HEIGHT_CLASSES[height];

  const getVariant = (): 'default' | 'success' | 'warning' | 'danger' => {
    if (clampedProgress >= 100) return 'success';
    if (clampedProgress >= 75) return 'default';
    if (clampedProgress >= 25) return 'warning';
    return 'default';
  };

  const activeVariant = variant === 'default' ? getVariant() : variant;
  const activeColor = VARIANT_COLORS[activeVariant];

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  };

  return (
    <div className={`w-full ${className}`}>
      {(showLabel || showPercentage) && (
        <div className="flex justify-between items-center mb-1">
          {showLabel && current !== undefined && total !== undefined && (
            <span className="text-sm text-gray-600">
              {formatBytes(current)} / {formatBytes(total)}
            </span>
          )}
          {showPercentage && (
            <span className="text-sm font-medium text-gray-700">
              {clampedProgress.toFixed(1)}%
            </span>
          )}
        </div>
      )}
      <div className={`w-full bg-gray-200 rounded-full ${heightClass} overflow-hidden`}>
        <div
          className={`${heightClass} ${activeColor} rounded-full transition-all duration-300 ease-out`}
          style={{ width: `${clampedProgress}%` }}
        />
      </div>
    </div>
  );
};
