import { useEffect, useRef } from 'react';
import { aiVoiceLevel, aiWordAt } from '../services/voice';

/** Quả cầu hồng lơ lửng trên màn hình điện thoại, phập phồng theo nhịp nói của AI.
 * Nhịp lấy theo thứ tự: âm lượng thật (giọng máy chủ) → từng từ giọng trình duyệt đọc tới → nhịp mô phỏng như tiếng nói (khi trình duyệt không báo từng từ).
 * Mỗi khung hình chỉ ghi biến CSS --lvl (0..1), không render lại React. AI im thì quả cầu nhỏ, mờ và thở chậm. */
export default function VoiceOrb({ speaking }: { speaking: boolean }) {
  const ref = useRef<HTMLDivElement>(null), on = useRef(speaking);
  on.current = speaking;
  useEffect(() => {
    let frame = 0, v = 0;
    const tick = (t: number) => {
      let target = 0;
      if (on.current) {
        const loud = aiVoiceLevel(), word = t - aiWordAt();
        target = loud !== null ? Math.min(1, loud * 4)
          : word < 1200 ? 0.3 + 0.7 * Math.max(0, 1 - word / 280) // nháy ở mỗi từ, lắng xuống giữa hai từ
          : 0.3 + 0.6 * Math.abs(Math.sin(t / 95)) * (0.55 + 0.45 * Math.sin(t / 410)); // ~5 âm tiết/giây, lên xuống theo câu
      }
      v += (target - v) * (target > v ? 0.35 : 0.12); // lên nhanh, xuống chậm như ánh sáng
      ref.current?.style.setProperty('--lvl', v.toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div className={`voice-orb ${speaking ? 'speaking' : ''}`} aria-hidden="true">
    <div ref={ref} className="voice-orb-float"><span className="voice-orb-glow"/><span className="voice-orb-core"/></div>
  </div>;
}
