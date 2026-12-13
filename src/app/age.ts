// How long ago something happened, as short as the palette and the picker say it.

/** `ms` milliseconds ago: "just now", "6 min ago", "2 h ago", "yesterday", "3 days ago". */
export function shortAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;
  const years = Math.floor(days / 365);
  return years <= 1 ? "1 year ago" : `${years} years ago`;
}

/** git's relative date ("2 hours ago") in the same short form. */
export function shortGitAge(date: string): string {
  if (date === "1 day ago" || date === "24 hours ago") return "yesterday";
  return date
    .replace(/(\d+) seconds? ago/, "just now")
    .replace(/(\d+) minutes? ago/, "$1 min ago")
    .replace(/(\d+) hours? ago/, "$1 h ago");
}
