declare const __APP_BUILD_TIME__: string | undefined;

export function formatBuildTimestamp(
  date: Date,
  timeZone = 'Asia/Ho_Chi_Minh',
): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const month = parts.find((p) => p.type === 'month')?.value ?? '00';
  const day = parts.find((p) => p.type === 'day')?.value ?? '00';
  const rawHour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const hour = rawHour === '24' ? '00' : rawHour;
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';

  return `${month}${day} ${hour}:${minute}`;
}

export const APP_BUILD_TIME: string =
  typeof __APP_BUILD_TIME__ === 'string' && __APP_BUILD_TIME__.trim()
    ? __APP_BUILD_TIME__
    : formatBuildTimestamp(new Date());
