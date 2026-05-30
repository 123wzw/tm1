import React, { useCallback, useRef } from 'react';

export interface FileUploadProps {
  onFileSelect: (file: File) => void;
  accept?: string;
  maxSize?: number;
  disabled?: boolean;
  className?: string;
}

export const FileUpload: React.FC<FileUploadProps> = ({
  onFileSelect,
  accept = 'video/*',
  maxSize = 500 * 1024 * 1024,
  disabled = false,
  className = '',
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleClick = useCallback(() => {
    if (!disabled && inputRef.current) {
      inputRef.current.click();
    }
  }, [disabled]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        if (file.size > maxSize) {
          alert(`文件过大，最大支持 ${maxSize / (1024 * 1024)} MB`);
          return;
        }
        onFileSelect(file);
      }
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    },
    [onFileSelect, maxSize]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const file = e.dataTransfer.files?.[0];
      if (file && !disabled) {
        if (file.size > maxSize) {
          alert(`文件过大，最大支持 ${maxSize / (1024 * 1024)} MB`);
          return;
        }
        onFileSelect(file);
      }
    },
    [onFileSelect, maxSize, disabled]
  );

  return (
    <div
      className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
        disabled
          ? 'bg-gray-100 border-gray-300 cursor-not-allowed'
          : 'bg-white border-gray-300 hover:border-blue-500 hover:bg-blue-50'
      } ${className}`}
      onClick={handleClick}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={handleChange}
        disabled={disabled}
      />
      <svg
        className="mx-auto h-12 w-12 text-gray-400"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
        />
      </svg>
      <p className="mt-2 text-sm text-gray-600">
        <span className="font-medium text-blue-600">点击上传</span> 或拖拽文件到此处
      </p>
      <p className="mt-1 text-xs text-gray-500">
        支持 MP4 格式，最大 {(maxSize / (1024 * 1024)).toFixed(0)} MB
      </p>
    </div>
  );
};
