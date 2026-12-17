import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FiChevronLeft } from 'react-icons/fi';

interface HeaderProps {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  /* タイトルの代わりにロゴ画像を表示（トップページ用） */
  logo?: boolean;
}

export const Header: React.FC<HeaderProps> = ({ title, subtitle, showBack = false, onBack, logo = false }) => {
  const navigate = useNavigate();

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else {
      navigate(-1);
    }
  };

  if (logo) {
    return (
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-[#e1eaf3]">
        <div className="flex items-center justify-center h-16 px-4">
          <img src="/images/logo.png" alt={title} className="h-12 w-auto" />
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-[#e1eaf3]">
      <div className="flex items-center h-[60px] px-3 gap-2">
        {showBack ? (
          <button onClick={handleBack} className="tap-round flex-shrink-0" aria-label="もどる">
            <FiChevronLeft className="w-6 h-6" />
          </button>
        ) : (
          <span className="w-11 flex-shrink-0" />
        )}
        <div className="flex-1 min-w-0 text-center">
          <h1 className="text-[1.12rem] font-extrabold text-ink leading-tight truncate">{title}</h1>
          {subtitle && (
            <p className="text-[0.76rem] font-bold text-primary-500 leading-tight truncate mt-0.5">{subtitle}</p>
          )}
        </div>
        <span className="w-11 flex-shrink-0" />
      </div>
    </header>
  );
};
