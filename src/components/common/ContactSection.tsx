import React from 'react';
import { FiChevronDown, FiChevronUp, FiHelpCircle, FiMail, FiMessageCircle, FiPhoneCall } from 'react-icons/fi';
import { CONTACT } from '../../lib/contact';

// 困ったときの連絡先（使い方・予約完了・マイ予約で共通）
// 電話はなるべく減らしたいので、公式アカウントを先に案内し、電話番号は「急ぎのとき」を開いたときだけ見せる（2026-12-25 指示）
export const ContactSection: React.FC = () => {
  const [showPhone, setShowPhone] = React.useState(false);
  return (
    <section className="animate-fade-in-up">
      <h2 className="sec-title">
        <span className="sec-num"><FiHelpCircle className="w-4 h-4" /></span>
        困ったとき
      </h2>
      <div className="box p-4 space-y-4">
        <div>
          <p className="mb-2 text-[1rem] font-bold text-ink">まずはLINEで聞いてください</p>
          <a href={CONTACT.lineUrl} className="btn btn-line w-full !min-h-[60px] !text-[1.12rem]">
            <FiMessageCircle className="w-6 h-6" />
            公式LINEで聞く
          </a>
        </div>
        <a href={`mailto:${CONTACT.mail}`} className="btn btn-white w-full">
          <FiMail className="w-5 h-5" />
          メールで聞く
        </a>
        <div className="pt-3 border-t border-[#e1eaf3]">
          <button
            type="button"
            onClick={() => setShowPhone((v) => !v)}
            aria-expanded={showPhone}
            className="btn btn-sm btn-white w-full"
          >
            扉が開かないなど急ぎのとき
            {showPhone ? <FiChevronUp className="w-5 h-5" /> : <FiChevronDown className="w-5 h-5" />}
          </button>
          {showPhone && (
            <div className="mt-4 space-y-3">
              {[CONTACT.weekday, CONTACT.other].map((c) => (
                <div key={c.tel}>
                  <p className="mb-1.5 text-[0.95rem] font-bold text-ink-soft">{c.label}</p>
                  <a href={`tel:${c.tel.replace(/-/g, '')}`} className="btn btn-white w-full">
                    <FiPhoneCall className="w-5 h-5" />
                    {c.tel}
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
