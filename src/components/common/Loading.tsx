import React from 'react';
import { FaBasketballBall } from 'react-icons/fa';

interface LoadingProps {
  fullScreen?: boolean;
  text?: string;
}

export const Loading: React.FC<LoadingProps> = ({ fullScreen = false, text = '読み込み中...' }) => {
  const content = (
    <div className="flex flex-col items-center justify-center gap-3">
      <FaBasketballBall className="w-10 h-10 text-sun-500 animate-bounce" />
      <p className="text-ink-mute text-[0.94rem] font-bold">{text}</p>
    </div>
  );

  if (fullScreen) {
    return <div className="min-h-screen flex items-center justify-center bg-[#f2f7fc]">{content}</div>;
  }

  return <div className="py-8">{content}</div>;
};
