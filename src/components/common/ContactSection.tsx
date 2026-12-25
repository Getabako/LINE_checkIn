import React from 'react';
import { FiHelpCircle, FiMail, FiMessageCircle, FiPhoneCall } from 'react-icons/fi';
import { CONTACT } from '../../lib/contact';

// 困ったときの連絡先（使い方・予約完了・マイ予約で共通）
export const ContactSection: React.FC = () => (
  <section className="animate-fade-in-up">
    <h2 className="sec-title">
      <span className="sec-num"><FiHelpCircle className="w-4 h-4" /></span>
      困ったとき
    </h2>
    <div className="box p-4 space-y-4">
      {[CONTACT.weekday, CONTACT.other].map((c) => (
        <div key={c.tel}>
          <p className="mb-1.5 text-[0.95rem] font-bold text-ink-soft">{c.label}</p>
          <a href={`tel:${c.tel.replace(/-/g, '')}`} className="btn btn-blue w-full">
            <FiPhoneCall className="w-5 h-5" />
            {c.tel}
          </a>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <a href={CONTACT.lineUrl} className="btn btn-line w-full">
          <FiMessageCircle className="w-5 h-5" />
          LINE
        </a>
        <a href={`mailto:${CONTACT.mail}`} className="btn btn-white w-full">
          <FiMail className="w-5 h-5" />
          メール
        </a>
      </div>
    </div>
  </section>
);
