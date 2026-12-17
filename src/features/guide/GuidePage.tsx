import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FiCalendar, FiXCircle, FiKey, FiFileText, FiRepeat, FiAward, FiHelpCircle,
  FiMapPin, FiGrid, FiCreditCard, FiList, FiDownload, FiMail, FiHome, FiMessageCircle,
} from 'react-icons/fi';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { ILLUST } from '../../lib/illust';

// 使い方の 1 項目（アイコン＋短い言葉。押せない表示）
const Item: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({ icon, children }) => (
  <li className="info-row !items-start">
    <span className="info-icon">{icon}</span>
    <span className="pt-1.5 text-[0.95rem] text-ink-soft leading-[1.8]">{children}</span>
  </li>
);

const Section: React.FC<{ icon: React.ReactNode; title: string; children: React.ReactNode }> = ({ icon, title, children }) => (
  <section className="animate-fade-in-up">
    <h2 className="sec-title">
      <span className="sec-num">{icon}</span>
      {title}
    </h2>
    {children}
  </section>
);

export const GuidePage: React.FC = () => {
  const navigate = useNavigate();

  // 予約の流れ（絵で見せる）
  const flow = [
    { Icon: FiMapPin, label: '場所' },
    { Icon: FiGrid, label: '施設' },
    { Icon: FiCalendar, label: '日時' },
    { Icon: FiCreditCard, label: '支払い' },
    { Icon: FiKey, label: '番号' },
  ];

  // 入館・退館（絵で見せる）
  const entry = [
    { img: ILLUST.stepPhone, text: '番号を確認' },
    { img: ILLUST.stepDoor, text: 'ドアキーに入力' },
    { img: ILLUST.stepExit, text: '帰りはボタンで施錠' },
  ];

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="使い方" showBack />

      <main className="px-4 pt-5 pb-32 space-y-8">
        {/* 予約の流れ */}
        <Section icon={<FiCalendar className="w-4 h-4" />} title="予約の流れ">
          <div className="box p-4">
            <ol className="flex items-start justify-between">
              {flow.map((f, i) => (
                <li key={f.label} className="flex-1 flex flex-col items-center relative">
                  {i > 0 && <span className="absolute top-6 right-1/2 w-full h-[3px] bg-primary-100" />}
                  <span className="relative z-10 w-12 h-12 rounded-2xl bg-primary-500 text-white flex items-center justify-center">
                    <f.Icon className="w-6 h-6" />
                  </span>
                  <span className="mt-1 text-[0.8rem] font-bold text-ink-soft">{f.label}</span>
                </li>
              ))}
            </ol>
            <p className="note text-center mt-3">予約は90日先まで・番号はLINEにも届く</p>
          </div>
        </Section>

        {/* 入館・退館 */}
        <Section icon={<FiKey className="w-4 h-4" />} title="入館・退館">
          <ol className="grid grid-cols-3 gap-2">
            {entry.map((e, i) => (
              <li key={i} className="flex flex-col items-center text-center">
                <div className="relative w-full aspect-square rounded-2xl bg-white border border-[#e1eaf3] overflow-hidden">
                  <img src={e.img} alt="" className="w-full h-full object-contain" />
                  <span className="absolute top-1.5 left-1.5 w-7 h-7 rounded-lg bg-sun-500 text-white text-[0.9rem] font-extrabold flex items-center justify-center">
                    {i + 1}
                  </span>
                </div>
                <span className="mt-1.5 text-[0.82rem] font-bold text-ink-soft leading-[1.6]">{e.text}</span>
              </li>
            ))}
          </ol>
        </Section>

        {/* 予約の確認・キャンセル */}
        <Section icon={<FiXCircle className="w-4 h-4" />} title="確認・キャンセル">
          <ul className="box px-4 py-2">
            <Item icon={<FiList className="w-5 h-5" />}>マイ予約で予約・履歴を確認</Item>
            <Item icon={<FiXCircle className="w-5 h-5" />}>
              利用開始の<b className="text-ink">24時間前まで無料</b>・全額自動返金。以降は料金の100%（返金なし）
            </Item>
            <Item icon={<FiRepeat className="w-5 h-5" />}>変更はキャンセルして取り直し</Item>
          </ul>
        </Section>

        {/* 領収書 */}
        <Section icon={<FiFileText className="w-4 h-4" />} title="領収書">
          <ul className="box px-4 py-2">
            <Item icon={<FiList className="w-5 h-5" />}>マイ予約の「領収書」をタップ</Item>
            <Item icon={<FiDownload className="w-5 h-5" />}>宛名を入れて PDF 保存</Item>
            <Item icon={<FiMail className="w-5 h-5" />}>メールで送ることもできます</Item>
          </ul>
        </Section>

        {/* 定期利用・会員 */}
        <Section icon={<FiAward className="w-4 h-4" />} title="定期利用・会員">
          <ul className="box px-4 py-2">
            <Item icon={<FiRepeat className="w-5 h-5" />}>年間の定期予約は運営が登録し、マイ予約に表示</Item>
            <Item icon={<FiAward className="w-5 h-5" />}>会員割引は予約時に自動で適用（請求書払いの方はオンライン決済なし）</Item>
            <Item icon={<FiMessageCircle className="w-5 h-5" />}>割引区分・更新・退会は「マイ予約」の会員カードか、運営へ</Item>
          </ul>
        </Section>

        {/* お問い合わせ */}
        <Section icon={<FiHelpCircle className="w-4 h-4" />} title="お問い合わせ">
          <div className="box-soft px-4 py-3 flex items-center gap-3">
            <FiMessageCircle className="w-7 h-7 text-line-green flex-shrink-0" />
            <p className="text-[0.95rem] font-bold text-ink-soft">LINE公式アカウントから</p>
          </div>
        </Section>
      </main>

      <div className="footer-bar">
        <Button fullWidth onClick={() => navigate('/')}>
          <FiHome className="w-5 h-5" />
          トップへ
        </Button>
      </div>
    </div>
  );
};
