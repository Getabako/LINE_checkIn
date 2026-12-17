import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FiStar, FiCheck, FiHome } from 'react-icons/fi';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { Loading } from '../../components/common/Loading';
import { reviewApi, Review } from '../../lib/api';
import clsx from 'clsx';
import { ILLUST } from '../../lib/illust';

export const ReviewPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const checkinId = searchParams.get('checkinId');
  const isMock = searchParams.get('mock') === 'true';

  const [rating, setRating] = React.useState(0);
  const [comment, setComment] = React.useState('');
  const [isLoading, setIsLoading] = React.useState(false);
  const [isCheckingExisting, setIsCheckingExisting] = React.useState(true);
  const [existingReview, setExistingReview] = React.useState<Review | null>(null);
  const [submitted, setSubmitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (isMock || !checkinId) {
      setIsCheckingExisting(false);
      return;
    }

    reviewApi.getByCheckin(checkinId)
      .then((review) => {
        if (review) {
          setExistingReview(review);
          setRating(review.rating);
          setComment(review.comment);
        }
        setIsCheckingExisting(false);
      })
      .catch(() => {
        setIsCheckingExisting(false);
      });
  }, [checkinId, isMock]);

  const handleSubmit = async () => {
    if (rating === 0) return;

    // モックモード: API呼ばず成功扱い
    if (isMock) {
      setSubmitted(true);
      return;
    }

    if (!checkinId) return;

    setIsLoading(true);
    setError(null);

    try {
      await reviewApi.create({ checkinId, rating, comment: comment.trim() });
      setSubmitted(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'レビューの投稿に失敗しました';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  if (isCheckingExisting) {
    return <Loading fullScreen text="読み込み中..." />;
  }

  if (!checkinId && !isMock) {
    return (
      <div className="min-h-screen bg-[#f2f7fc] flex items-center justify-center p-4">
        <div className="text-center">
          <p className="text-red-500 font-bold mb-4">予約情報が見つかりません</p>
          <Button onClick={() => navigate('/')}>ホームに戻る</Button>
        </div>
      </div>
    );
  }

  const Stars: React.FC<{ value: number; size: string }> = ({ value, size }) => (
    <div className="flex justify-center gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <FiStar key={star} className={clsx(size, star <= value ? 'fill-sun-400 text-sun-400' : 'text-gray-200')} />
      ))}
    </div>
  );

  // 投稿完了画面
  if (submitted) {
    return (
      <div className="min-h-screen bg-[#f2f7fc]">
        <Header title="レビュー完了" />
        <main className="px-4 pt-8 pb-10">
          <div className="text-center animate-fade-in-up">
            <img src={ILLUST.review} alt="" className="w-52 h-52 mx-auto object-contain mix-blend-multiply" />
            <h2 className="text-[1.5rem] font-extrabold text-ink mb-2">ありがとうございます</h2>
            <Stars value={rating} size="w-7 h-7" />
            <Button className="mt-8 w-full" onClick={() => navigate('/')}>
              <FiHome className="w-5 h-5" />
              ホームへ
            </Button>
          </div>
        </main>
      </div>
    );
  }

  // 既存レビューがある場合
  if (existingReview) {
    return (
      <div className="min-h-screen bg-[#f2f7fc]">
        <Header title="レビュー" showBack />
        <main className="px-4 pt-8 pb-10">
          <div className="text-center animate-fade-in-up">
            <img src={ILLUST.review} alt="" className="w-40 h-40 mx-auto object-contain mix-blend-multiply" />
            <h2 className="text-[1.25rem] font-extrabold text-ink mb-3">投稿ずみ</h2>
            <Stars value={existingReview.rating} size="w-8 h-8" />
            {existingReview.comment && (
              <p className="box p-4 text-left mt-5 text-ink-soft leading-[1.8]">{existingReview.comment}</p>
            )}
            <Button variant="secondary" className="mt-6 w-full" onClick={() => navigate('/')}>
              <FiHome className="w-5 h-5" />
              ホームへ
            </Button>
          </div>
        </main>
      </div>
    );
  }

  const labels = ['', '不満', 'やや不満', 'ふつう', 'よかった', '最高'];

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="レビュー" showBack />

      <main className="px-4 pt-4 pb-32">
        <div className="text-center mb-4 animate-fade-in-up">
          <img src={ILLUST.review} alt="" className="w-44 h-44 mx-auto object-contain mix-blend-multiply" />
          <h2 className="text-[1.3rem] font-extrabold text-ink">いかがでしたか？</h2>
        </div>

        {/* 星評価（押せる） */}
        <div className="flex justify-center gap-1.5 animate-fade-in-up">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              onClick={() => setRating(star)}
              className="w-14 h-14 flex items-center justify-center rounded-2xl active:scale-90 transition-transform"
              aria-label={`星${star}つ`}
            >
              <FiStar
                className={clsx(
                  'w-11 h-11 transition-colors',
                  star <= rating ? 'fill-sun-400 text-sun-400' : 'text-[#cfdceb]'
                )}
              />
            </button>
          ))}
        </div>
        <p className="text-center text-[1.05rem] text-sun-700 font-extrabold mt-1 h-8">{labels[rating]}</p>

        {/* コメント入力 */}
        <section className="mt-4 animate-fade-in-up">
          <label className="block font-extrabold text-ink mb-2">
            ひとこと<span className="text-[0.8rem] font-bold text-ink-mute">（任意）</span>
          </label>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="感想・ご要望"
            rows={4}
            maxLength={500}
            className="field py-3 resize-none leading-[1.8]"
          />
          <p className="note text-right">{comment.length}/500</p>
        </section>

        {error && (
          <div className="mt-4 px-4 py-3 bg-red-50 rounded-2xl">
            <p className="text-red-700 font-bold text-[0.92rem]">{error}</p>
          </div>
        )}
      </main>

      <div className="footer-bar">
        <Button fullWidth disabled={rating === 0} loading={isLoading} onClick={handleSubmit}>
          <FiCheck className="w-5 h-5" />
          {rating === 0 ? '星をえらぶ' : '投稿する'}
        </Button>
      </div>
    </div>
  );
};
