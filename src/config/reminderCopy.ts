import type { Habit } from '@/models';

/**
 * 알림 본문 (#187). 제목은 습관 이름이다.
 *
 * `copy.ts`가 아니라 따로 두는 이유: 발송하는 Edge Function이 이 파일을 import한다.
 * `copy.ts`를 import하면 앱의 모든 문구가 함수에 함께 배포된다.
 */
export function reminderBody(habit: Pick<Habit, 'kind' | 'floor' | 'floorUnit'>): string {
  const amount = habit.kind === 'binary' ? '한 번' : `${habit.floor}${habit.floorUnit}`;
  return `${amount}${endsInConsonant(amount) ? '이면' : '면'} 충분해요`;
}

/** 받침이 있는 한글로 끝나는가. */
function endsInConsonant(text: string): boolean {
  const code = text.charCodeAt(text.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0;
}
