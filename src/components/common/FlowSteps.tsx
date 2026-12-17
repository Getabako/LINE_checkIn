import React from 'react';
import clsx from 'clsx';
import { FiMapPin, FiGrid, FiCalendar, FiCreditCard, FiKey, FiCheck } from 'react-icons/fi';

// 予約の流れのどこにいるかを示す帯（押せない表示）
const STEPS = [
  { label: '場所', Icon: FiMapPin },
  { label: '施設', Icon: FiGrid },
  { label: '日時', Icon: FiCalendar },
  { label: '確認', Icon: FiCreditCard },
  { label: '入館', Icon: FiKey },
];

export const FlowSteps: React.FC<{ current: number }> = ({ current }) => (
  <ol className="flex items-start justify-between mb-5 px-1" aria-label="予約の流れ">
    {STEPS.map((s, i) => {
      const n = i + 1;
      const done = n < current;
      const active = n === current;
      return (
        <li key={s.label} className="relative flex-1 flex flex-col items-center">
          {i > 0 && (
            <span
              className={clsx(
                'absolute top-[18px] right-1/2 w-full h-[3px] -z-0',
                n <= current ? 'bg-primary-300' : 'bg-[#dde7f1]'
              )}
            />
          )}
          <span
            className={clsx(
              'relative z-10 w-9 h-9 rounded-full flex items-center justify-center',
              active && 'bg-primary-500 text-white ring-4 ring-primary-100',
              done && 'bg-primary-300 text-white',
              !active && !done && 'bg-[#e6edf5] text-[#a3b1c0]'
            )}
          >
            {done ? <FiCheck className="w-4 h-4" /> : <s.Icon className="w-4 h-4" />}
          </span>
          <span
            className={clsx(
              'mt-1 text-[0.72rem] font-bold leading-tight',
              active ? 'text-primary-600' : done ? 'text-primary-400' : 'text-[#a3b1c0]'
            )}
          >
            {s.label}
          </span>
        </li>
      );
    })}
  </ol>
);
