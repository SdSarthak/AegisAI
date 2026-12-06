/**
 * Formats a Date object into a user-friendly string.
 * Example format: "11 Jun 2026, 10:30 AM"
 * 
 * @param date The date to format
 * @returns The formatted date string
 */
export function formatLastUpdated(date: Date): string {
  const day = date.getDate();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[date.getMonth()];
  const year = date.getFullYear();

  let hours = date.getHours();
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;

  return `${day} ${month} ${year}, ${hours}:${minutes} ${ampm}`;
}

// NEW FUNCTION
export function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diff = now.getTime() - date.getTime();

  const seconds = Math.floor(diff / 1000);

  if (seconds < 60) return "Just now";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return `${minutes} minute${minutes > 1 ? "s" : ""} ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return `${hours} hour${hours > 1 ? "s" : ""} ago`;

  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";

  return `${days} days ago`;
}

const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The API stores times in UTC but sends most of them without an offset
 * ("2026-12-06T11:42:48.657882"), which browsers read as local time. Read a
 * timestamp that has no offset as UTC. Date-only strings are already UTC.
 * The fraction is cut to milliseconds so every browser parses it.
 */
export function parseServerDate(value: string): Date {
  const iso = value.trim().replace(/(\.\d{3})\d+/, '$1')
  return new Date(HAS_OFFSET.test(iso) || DATE_ONLY.test(iso) ? iso : `${iso}Z`)
}
