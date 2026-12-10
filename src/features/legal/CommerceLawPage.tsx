import React from 'react';
import { Header } from '../../components/common/Header';

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-3 py-3 border-b border-gray-100 last:border-b-0">
    <div className="text-xs sm:text-sm font-semibold text-primary-800">{label}</div>
    <div className="sm:col-span-2 text-sm text-gray-700 whitespace-pre-wrap">{children}</div>
  </div>
);

export const CommerceLawPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50 via-white to-white">
      <Header title="特定商取引法に基づく表記" showBack={window.history.length > 1} />

      <main className="p-4 pb-12">
        <div className="bg-white rounded-2xl shadow-card border border-gray-100/50 p-5">
          <Row label="販売業者">株式会社Local Power</Row>
          <Row label="販売責任者">寺田耕也</Row>
          <Row label="所在地">
            〒010-0962{'\n'}秋田県秋田市八橋大畑2-3-1 White Cube 1F
          </Row>
          <Row label="会社HP">
            <a
              href="https://lpower.jp/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary-600 underline break-all"
            >
              https://lpower.jp/
            </a>
          </Row>
          <Row label="電話番号">018-838-6943</Row>
          <Row label="メールアドレス">mintai@lpower.jp</Row>
          <Row label="商品価格・その他必要費用">
            予約時の事前決済（クレジットカード・PayPay）を基本としております。{'\n'}
            イベントは、申込み時に参加費をクレジットカードまたは PayPay でお支払いいただきます。{'\n'}
            年間契約の場合は請求書による使用日に属する月末締、翌月末払いの請求書を発行し、振り込みでの支払いをお願いする場合もございます。
          </Row>
          <Row label="予約期限・商品等の引渡し時期">
            利用日時の1分前までご予約が可能です。{'\n'}
            予約日時に現地（やばせ店：八橋南2-8-2 ／ ASP店：八橋大畑1-3-20）にお越しいただき、電子キーに暗証番号を入力し、入室し、清掃後、予約時間内に施錠し、退室してください。
          </Row>
          <Row label="返品・キャンセル">
            ご利用開始時間の24時間前まで：無料{'\n'}
            ご利用開始時間の24時間未満：100％{'\n'}
            ※キャンセル受付期間はご利用開始時間を基点としております。ご利用開始日時が 1月1日 13:00 の場合、無料でキャンセルできるのは 12月31日 12:59 までとなります。{'\n'}
            イベントの申込み：開催日の前日まで無料（全額返金）、当日以降：100％{'\n'}
            ※当社の都合でキャンセルになった場合、速やかに全額返金します。
          </Row>
          <Row label="利用回数・定期利用の制限について">
            利用回数の制限はございません。{'\n'}
            また弊社と年間で契約し、週次で定期利用頂ける方へは250円/時の値引きをさせて頂きます。
          </Row>
          <Row label="月額会員（定期課金）について">
            月額会員は、会員区分ごとに定めた月額（税込。申込み画面に表示します）を、申込み日と、以後毎月の同じ日（更新日）に、ご登録のクレジットカードで自動決済します。{'\n'}
            契約期間の定めはなく、解約するまで毎月自動で更新します。{'\n'}
            解約は、アプリの「マイ予約」からいつでも手続きできます。解約後も、次回更新日の前日までは会員としてご利用いただけ、以後の請求はありません。月の途中で解約した場合の日割り返金はありません。
          </Row>
          <Row label="商品代金以外に必要な料金">消費税が10％かかります。</Row>
        </div>
      </main>
    </div>
  );
};
