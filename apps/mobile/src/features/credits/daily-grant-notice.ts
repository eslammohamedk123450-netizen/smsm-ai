export interface DailyGrantNoticeInput {
  error: { message?: string } | null;
  isArabic: boolean;
}

/**
 * The balance screen asks the server for the daily credit grant every time it
 * opens. When that call fails the balance shown is still true, but the user is
 * owed the reason their daily credits did not arrive.
 */
export function describeDailyGrantNotice(input: DailyGrantNoticeInput): string | null {
  if (!input.error) return null;
  return input.isArabic
    ? "لم يتمكن الخادم من صرف رصيد اليوم. الرصيد الظاهر هو آخر رصيد مسجل، وأعد فتح الشاشة للمحاولة مرة أخرى."
    : "The server could not grant your daily credits. The balance shown is your last recorded balance; reopen this screen to try again.";
}
